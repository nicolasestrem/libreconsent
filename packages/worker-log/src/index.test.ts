// SPDX-License-Identifier: MIT
import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import worker from "./index";

const ORIGIN = "https://app.example.test";
const TOKEN = "local-test-bearer-token";
const CONSENT_ID = "550e8400-e29b-41d4-a716-446655440000";
const RATE_LIMIT_WINDOW_MS = 60_000;
const MIN_WINDOW_REMAINING_MS = 15_000;

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM consent_receipts").run();
});

function receipt(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    consentId: CONSENT_ID,
    host: "app.example.test",
    revision: 1,
    categories: { analytics: true, marketing: false },
    ts: "2026-07-27T10:00:00.000Z",
    action: "consent",
    ...overrides,
  };
}

async function dispatch(request: Request): Promise<Response> {
  return worker.fetch(request, env);
}

function post(
  body: unknown = receipt(),
  headers: Record<string, string> = {},
): Promise<Response> {
  return dispatch(
    new Request("https://worker.example.test/receipt", {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
}

function postRaw(
  body: BodyInit | null,
  headers: Record<string, string> = {},
): Promise<Response> {
  return dispatch(
    new Request("https://worker.example.test/receipt", {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        ...headers,
      },
      body,
    }),
  );
}

function get(consentId = CONSENT_ID, token = TOKEN): Promise<Response> {
  return dispatch(
    new Request(
      `https://worker.example.test/receipts/${encodeURIComponent(consentId)}`,
      {
        headers: { authorization: `Bearer ${token}` },
      },
    ),
  );
}

/** Test env whose every D1 statement rejects with `error`. */
function envWithFailingDb(
  error: Error,
  overrides: Record<string, unknown> = {},
): unknown {
  const statement = {
    bind: () => statement,
    run: () => Promise.reject(error),
    all: () => Promise.reject(error),
  };
  return {
    ALLOWED_ORIGINS: env.ALLOWED_ORIGINS,
    AUDIT_BEARER_TOKEN: env.AUDIT_BEARER_TOKEN,
    RETENTION_DAYS: env.RETENTION_DAYS,
    RECEIPT_RATE_LIMITER: { limit: async () => ({ success: true }) },
    DB: { prepare: () => statement },
    ...overrides,
  };
}

describe("D1 migration", () => {
  test("creates only the approved receipt columns and indexes", async () => {
    const columns = await env.DB.prepare(
      "PRAGMA table_info(consent_receipts)",
    ).all<{ name: string }>();
    expect(columns.results.map((column) => column.name)).toEqual([
      "id",
      "consent_id",
      "host",
      "revision",
      "categories",
      "ts",
      "action",
      "received_at",
    ]);

    const indexes = await env.DB.prepare(
      "PRAGMA index_list(consent_receipts)",
    ).all<{ name: string }>();
    expect(indexes.results.map((index) => index.name).sort()).toEqual([
      "consent_receipts_audit_idx",
      "consent_receipts_purge_idx",
    ]);
    expect(
      columns.results.some((column) =>
        /ip|user_agent|fingerprint|region|header/i.test(column.name),
      ),
    ).toBe(false);
  });

  test("lowercases legacy uppercase consent IDs so their trail stays reachable", async () => {
    const legacyId = "33333333-3333-4333-8333-ABCDEFABCDEF";
    const insert = env.DB.prepare(
      `INSERT INTO consent_receipts
         (consent_id, host, revision, categories, ts, action, received_at)
       VALUES (?, 'app.example.test', ?, '{"analytics":true}',
               '2026-07-27T10:00:00.000Z', 'consent', ?)`,
    );
    await env.DB.batch([
      insert.bind(legacyId, 1, "2026-07-27T10:00:01.000Z"),
      insert.bind(legacyId.toLowerCase(), 2, "2026-07-27T10:00:02.000Z"),
    ]);

    const migration = env.TEST_MIGRATIONS.find(
      ({ name }) => name === "0002_lowercase_consent_id.sql",
    );
    expect(migration).toBeDefined();
    for (const query of migration?.queries ?? []) {
      await env.DB.prepare(query).run();
    }

    const response = await get(legacyId);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      receipts: Array<{ consentId: string; revision: number }>;
    };
    expect(body.receipts.map((item) => item.revision)).toEqual([1, 2]);
    expect(new Set(body.receipts.map((item) => item.consentId))).toEqual(
      new Set([legacyId.toLowerCase()]),
    );
  });
});

describe("POST /receipt", () => {
  let cancelActiveRequestLoop: (() => void) | undefined;
  let activeRequestLoop: Promise<void> | undefined;

  afterEach(async () => {
    cancelActiveRequestLoop?.();
    await activeRequestLoop?.catch(() => undefined);
    cancelActiveRequestLoop = undefined;
    activeRequestLoop = undefined;
  });

  test("rejects missing, null, and unlisted origins without CORS", async () => {
    for (const origin of [undefined, "null", "https://other.example.test"]) {
      const headers = new Headers({ "content-type": "application/json" });
      if (origin !== undefined) {
        headers.set("origin", origin);
      }
      const response = await dispatch(
        new Request("https://worker.example.test/receipt", {
          method: "POST",
          headers,
          body: JSON.stringify(receipt()),
        }),
      );
      expect(response.status).toBe(403);
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    }
  });

  test("returns an allowed-origin CORS preflight", async () => {
    const response = await dispatch(
      new Request("https://worker.example.test/receipt", {
        method: "OPTIONS",
        headers: { origin: ORIGIN },
      }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(response.headers.get("access-control-allow-methods")).toBe(
      "POST, OPTIONS",
    );
  });

  test("requires JSON and caps the body at 16 KiB", async () => {
    const wrongType = await post(receipt(), {
      "content-type": "text/plain",
    });
    expect(wrongType.status).toBe(415);

    const oversized = await post({
      ...receipt(),
      padding: "x".repeat(16 * 1024),
    });
    expect(oversized.status).toBe(413);
    expect(oversized.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  test.each([
    ["unknown field", { ...receipt(), ip: "192.0.2.1" }],
    ["missing field", { ...receipt(), action: undefined }],
    [
      "non-v4 UUID",
      receipt({ consentId: "550e8400-e29b-11d4-a716-446655440000" }),
    ],
    ["zero revision", receipt({ revision: 0 })],
    ["fractional revision", receipt({ revision: 1.5 })],
    ["empty categories", receipt({ categories: {} })],
    ["non-boolean category", receipt({ categories: { analytics: 1 } })],
    ["non-ISO timestamp", receipt({ ts: "2026-07-27" })],
    ["invalid timestamp", receipt({ ts: "2026-02-30T10:00:00.000Z" })],
    ["invalid action", receipt({ action: "restore" })],
  ])("rejects %s", async (_name, body) => {
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  test("requires the payload host to match the allowed Origin host", async () => {
    const response = await post(receipt({ host: "other.example.test" }));
    expect(response.status).toBe(400);
  });

  test("stores a valid receipt with server-controlled received_at", async () => {
    const response = await post();
    expect(response.status).toBe(201);
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ stored: true });

    const stored = await env.DB.prepare(
      "SELECT * FROM consent_receipts WHERE consent_id = ?",
    )
      .bind(CONSENT_ID)
      .first<Record<string, unknown>>();
    expect(stored).toMatchObject({
      consent_id: CONSENT_ID,
      host: "app.example.test",
      revision: 1,
      categories: '{"analytics":true,"marketing":false}',
      ts: "2026-07-27T10:00:00.000Z",
      action: "consent",
    });
    expect(stored?.received_at).toMatch(ISO_TIMESTAMP);
    expect(stored).not.toHaveProperty("ip");
    expect(stored).not.toHaveProperty("user_agent");
    expect(stored).not.toHaveProperty("fingerprint");
  });

  test.each([
    ["invalid lead byte 0xff", new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x7d])],
    [
      "truncated 3-byte sequence",
      new Uint8Array([0x7b, 0x22, 0xe0, 0xa4, 0x22, 0x7d]),
    ],
    ["overlong encoding", new Uint8Array([0x7b, 0x22, 0xc0, 0xaf, 0x22, 0x7d])],
    [
      "lone surrogate",
      new Uint8Array([0x7b, 0x22, 0xed, 0xa0, 0x80, 0x22, 0x7d]),
    ],
  ])("rejects invalid UTF-8 body (%s)", async (_name, bytes) => {
    const response = await postRaw(bytes);
    expect(response.status).toBe(400);
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      error: "Request body must be valid UTF-8.",
    });
  });

  test("rejects otherwise valid receipt JSON containing an invalid UTF-8 byte", async () => {
    const bytes = new TextEncoder().encode(
      JSON.stringify(receipt({ categories: { "analytics#": true } })),
    );
    bytes[bytes.indexOf("#".charCodeAt(0))] = 0xff;
    // Lenient decoding would turn this into a storable receipt.
    expect(() => JSON.parse(new TextDecoder().decode(bytes))).not.toThrow();

    const response = await postRaw(bytes);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "Request body must be valid UTF-8.",
    });
    const stored = await env.DB.prepare(
      "SELECT id FROM consent_receipts",
    ).all();
    expect(stored.results).toEqual([]);
  });

  test("ignores a leading UTF-8 BOM (RFC 8259 section 8.1)", async () => {
    const response = await postRaw(`\uFEFF${JSON.stringify(receipt())}`);
    expect(response.status).toBe(201);
  });

  test.each([
    ["TypeError", new TypeError("stream failed")],
    ["RangeError", new RangeError("stream failed")],
    ["SyntaxError", new SyntaxError("Content-Length stream failed")],
  ])(
    "reports a body stream %s as unreadable, not as bad UTF-8, size, or JSON",
    async (_name, error) => {
      const response = await postRaw(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.error(error);
          },
        }),
      );
      expect(response.status).toBe(400);
      expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
      await expect(response.json()).resolves.toEqual({
        error: "Request body could not be read.",
      });
    },
  );

  test("keeps 413 when cancelling an oversized body stream fails", async () => {
    const response = await postRaw(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(16 * 1024 + 1).fill(0x20));
        },
        cancel() {
          throw new TypeError("cancel failed");
        },
      }),
    );
    expect(response.status).toBe(413);
  });

  test.each([
    ["malformed JSON", "{"],
    ["missing body", null],
  ])("keeps the JSON error for %s", async (_name, body) => {
    const response = await postRaw(body);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "Request body must contain valid JSON.",
    });
  });

  test.each(["GET", "HEAD", "PUT", "DELETE"])(
    "returns 405 with Allow for %s /receipt",
    async (method) => {
      const response = await dispatch(
        new Request("https://worker.example.test/receipt", { method }),
      );
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST, OPTIONS");
      expect(response.headers.get("cache-control")).toBe("no-store");
    },
  );

  test("accepts valid multibyte UTF-8 JSON", async () => {
    const response = await post(receipt({ categories: { préférence: true } }));
    expect(response.status).toBe(201);
  });

  test.each([
    ["empty string", ""],
    ["spaces only", "   "],
    ["non-numeric", "abc"],
    ["negative", "-1"],
    ["leading plus", "+10"],
    ["hexadecimal", "0x10"],
    ["exponent", "1e2"],
    ["decimal", "12.3"],
    ["conflicting duplicates", "123, 456"],
    ["trailing empty list item", "123, "],
    ["form feed whitespace", "\f123"],
    ["oversized conflicting with small", "16385, 100"],
    ["huge conflicting with small", "99999999999999999999, 1"],
  ])("rejects malformed Content-Length (%s) with 400", async (_name, value) => {
    const payload = JSON.stringify(receipt());
    const response = await postRaw(payload, { "content-length": value });
    expect(response.status).toBe(400);
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      error: "Content-Length header is invalid.",
    });
  });

  test("accepts consistent duplicate Content-Length values", async () => {
    const payload = JSON.stringify(receipt());
    const byteLen = new TextEncoder().encode(payload).byteLength;
    for (const value of [`${byteLen}, ${byteLen}`, `0${byteLen}, ${byteLen}`]) {
      const response = await postRaw(payload, { "content-length": value });
      expect(response.status).toBe(201);
    }
  });

  test.each([
    ["just over limit", "16385"],
    ["consistent oversized duplicates", "16385, 16385"],
    ["beyond MAX_SAFE_INTEGER", "99999999999999999999"],
    ["overflowing to Infinity", "9".repeat(400)],
  ])("rejects oversized Content-Length (%s) with 413", async (_name, value) => {
    const response = await postRaw(JSON.stringify(receipt()), {
      "content-length": value,
    });
    expect(response.status).toBe(413);
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  test("rejects spoofed mismatched Content-Length and enforces streaming cap", async () => {
    const payload = JSON.stringify(receipt());
    const byteLen = new TextEncoder().encode(payload).byteLength;

    const tooSmall = await postRaw(payload, { "content-length": "10" });
    expect(tooSmall.status).toBe(400);
    expect(tooSmall.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    await expect(tooSmall.json()).resolves.toEqual({
      error: "Content-Length does not match request body length.",
    });

    const tooLarge = await postRaw(payload, {
      "content-length": String(byteLen + 10),
    });
    expect(tooLarge.status).toBe(400);
    expect(tooLarge.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    await expect(tooLarge.json()).resolves.toEqual({
      error: "Content-Length does not match request body length.",
    });

    const spoofedOversized = await postRaw(
      JSON.stringify({ ...receipt(), padding: "x".repeat(16 * 1024) }),
      { "content-length": "10" },
    );
    expect(spoofedOversized.status).toBe(413);
    expect(spoofedOversized.headers.get("access-control-allow-origin")).toBe(
      ORIGIN,
    );
  });

  test("accepts an exact 16 KiB body and rejects oversized streamed or multibyte bodies", async () => {
    const exact = JSON.stringify(receipt()).padEnd(16 * 1024, " ");
    expect(new TextEncoder().encode(exact).byteLength).toBe(16 * 1024);
    expect((await postRaw(exact)).status).toBe(201);

    const streamed = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(8 * 1024).fill(0x20));
        controller.enqueue(new Uint8Array(8 * 1024 + 1).fill(0x20));
        controller.close();
      },
    });
    expect((await postRaw(streamed)).status).toBe(413);

    const multibytePayload = JSON.stringify(
      receipt({ categories: { ["é".repeat(8200)]: true } }),
    );
    expect(multibytePayload.length).toBeLessThan(16 * 1024);
    expect(
      new TextEncoder().encode(multibytePayload).byteLength,
    ).toBeGreaterThan(16 * 1024);
    expect((await postRaw(multibytePayload)).status).toBe(413);
  });

  test("rejects Content-Length 0 with a missing body", async () => {
    const response = await postRaw(null, { "content-length": "0" });
    expect(response.status).toBe(400);
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  test("limits each Origin and consent ID to 30 requests per minute", async () => {
    let cancelled = false;
    let cancelSleep: (() => void) | undefined;
    cancelActiveRequestLoop = () => {
      cancelled = true;
      cancelSleep?.();
    };

    const waitForSafeWindow = (): Promise<void> => {
      const remaining =
        RATE_LIMIT_WINDOW_MS - (Date.now() % RATE_LIMIT_WINDOW_MS);
      if (remaining >= MIN_WINDOW_REMAINING_MS) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          cancelSleep = undefined;
          resolve();
        }, remaining + 50);
        cancelSleep = () => {
          clearTimeout(timer);
          cancelSleep = undefined;
          resolve();
        };
      });
    };

    let result:
      | { windowStart: number; windowEnd: number; statuses: number[] }
      | undefined;

    const run = async (): Promise<void> => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await waitForSafeWindow();
        if (cancelled) {
          return;
        }
        const id =
          attempt === 0
            ? "8d41ad4e-32de-4e5b-9c88-a279bb5ee30a"
            : crypto.randomUUID();
        const windowStart = Math.floor(Date.now() / RATE_LIMIT_WINDOW_MS);
        const statuses: number[] = [];
        for (let index = 0; index < 31; index += 1) {
          if (cancelled) {
            return;
          }
          statuses.push((await post(receipt({ consentId: id }))).status);
        }
        const windowEnd = Math.floor(Date.now() / RATE_LIMIT_WINDOW_MS);
        if (attempt === 0 && windowEnd !== windowStart) {
          continue;
        }
        result = { windowStart, windowEnd, statuses };
        return;
      }
    };

    activeRequestLoop = run();
    await activeRequestLoop;

    if (!result) {
      throw new Error("Rate limit test cancelled before completion.");
    }
    expect(result.windowEnd).toBe(result.windowStart);
    expect(result.statuses.slice(0, 30)).toEqual(Array(30).fill(201));
    expect(result.statuses[30]).toBe(429);
  }, 45_000);

  test("normalizes UUIDv4 case for rate limiting and audit queries", async () => {
    let cancelled = false;
    let cancelSleep: (() => void) | undefined;
    cancelActiveRequestLoop = () => {
      cancelled = true;
      cancelSleep?.();
    };

    const waitForSafeWindow = (): Promise<void> => {
      const remaining =
        RATE_LIMIT_WINDOW_MS - (Date.now() % RATE_LIMIT_WINDOW_MS);
      if (remaining >= MIN_WINDOW_REMAINING_MS) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          cancelSleep = undefined;
          resolve();
        }, remaining + 50);
        cancelSleep = () => {
          clearTimeout(timer);
          cancelSleep = undefined;
          resolve();
        };
      });
    };

    let result:
      | {
          windowStart: number;
          windowEnd: number;
          lowerStatuses: number[];
          upperStatus: number;
        }
      | undefined;

    const run = async (): Promise<void> => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await waitForSafeWindow();
        if (cancelled) {
          return;
        }
        const lowerId =
          attempt === 0
            ? "11111111-1111-4111-8111-abcdefabcdef"
            : `11111111-1111-4111-8111-abcdefabcd0${attempt}`;
        const windowStart = Math.floor(Date.now() / RATE_LIMIT_WINDOW_MS);
        const lowerStatuses: number[] = [];
        for (let index = 0; index < 30; index += 1) {
          if (cancelled) {
            return;
          }
          lowerStatuses.push(
            (await post(receipt({ consentId: lowerId }))).status,
          );
        }
        const upperStatus = (
          await post(receipt({ consentId: lowerId.toUpperCase() }))
        ).status;
        const windowEnd = Math.floor(Date.now() / RATE_LIMIT_WINDOW_MS);
        if (attempt === 0 && windowEnd !== windowStart) {
          continue;
        }
        result = { windowStart, windowEnd, lowerStatuses, upperStatus };
        return;
      }
    };

    activeRequestLoop = run();
    await activeRequestLoop;

    if (!result) {
      throw new Error("UUID case rate limit test cancelled before completion.");
    }
    expect(result.windowEnd).toBe(result.windowStart);
    expect(result.lowerStatuses).toEqual(Array(30).fill(201));
    expect(result.upperStatus).toBe(429);

    const mixedId = "22222222-2222-4222-8222-AbCdEfAbCdEf";
    expect(
      (await post(receipt({ consentId: mixedId, revision: 1 }))).status,
    ).toBe(201);
    expect(
      (await post(receipt({ consentId: mixedId.toLowerCase(), revision: 2 })))
        .status,
    ).toBe(201);
    const auditResponse = await get(mixedId.toUpperCase());
    expect(auditResponse.status).toBe(200);
    const auditBody = (await auditResponse.json()) as {
      consentId: string;
      receipts: Array<{ consentId: string; revision: number }>;
    };
    expect(auditBody.consentId).toBe(mixedId.toLowerCase());
    expect(auditBody.receipts.map((item) => item.revision)).toEqual([1, 2]);
    expect(auditBody.receipts.map((item) => item.consentId)).toEqual([
      mixedId.toLowerCase(),
      mixedId.toLowerCase(),
    ]);
  }, 45_000);
});

describe("GET /receipts/:consentId", () => {
  test("requires the configured bearer token", async () => {
    const missing = await dispatch(
      new Request(`https://worker.example.test/receipts/${CONSENT_ID}`),
    );
    const wrong = await get(CONSENT_ID, "wrong-token");
    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(missing.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("rejects a malformed consent ID after authorization", async () => {
    expect((await get("not-a-uuid")).status).toBe(400);
  });

  test.each(["%E0%A4%A", "%", "%ZZ"])(
    "returns 401 before decoding malformed percent-encoding (%s)",
    async (segment) => {
      const missingAuth = await dispatch(
        new Request(`https://worker.example.test/receipts/${segment}`),
      );
      const wrongAuth = await dispatch(
        new Request(`https://worker.example.test/receipts/${segment}`, {
          headers: { authorization: "Bearer wrong-token" },
        }),
      );
      for (const response of [missingAuth, wrongAuth]) {
        expect(response.status).toBe(401);
        expect(response.headers.get("access-control-allow-origin")).toBeNull();
        expect(response.headers.get("cache-control")).toBe("no-store");
      }
    },
  );

  test.each([
    "%E0%A4%A",
    "%",
    "%2",
    "%ZZ",
    "%c0%af",
    "%2F",
    "%2f",
    "%25",
    "%252F",
    "%C3%A9",
  ])(
    "returns 400 for authenticated malformed or non-UUID encoding (%s)",
    async (segment) => {
      const response = await dispatch(
        new Request(`https://worker.example.test/receipts/${segment}`, {
          headers: { authorization: `Bearer ${TOKEN}` },
        }),
      );
      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toBe("no-store");
    },
  );

  test("handles encoded valid UUIDv4, trailing slashes, empty segment, and POST on malformed path", async () => {
    const encodedValid = await dispatch(
      new Request(
        "https://worker.example.test/receipts/550e8400-e29b-41d4-a716-44665544000%30",
        {
          headers: { authorization: `Bearer ${TOKEN}` },
        },
      ),
    );
    expect(encodedValid.status).toBe(200);

    const trailingSlash = await dispatch(
      new Request(`https://worker.example.test/receipts/${CONSENT_ID}/`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      }),
    );
    expect(trailingSlash.status).toBe(404);

    const emptySegment = await dispatch(
      new Request("https://worker.example.test/receipts/", {
        headers: { authorization: `Bearer ${TOKEN}` },
      }),
    );
    expect(emptySegment.status).toBe(404);

    const postMalformed = await dispatch(
      new Request("https://worker.example.test/receipts/%E0%A4%A", {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}` },
      }),
    );
    expect(postMalformed.status).toBe(405);
    expect(postMalformed.headers.get("allow")).toBe("GET");
  });

  test.each(["HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"])(
    "returns an identical 405 with Allow: GET for %s whatever the ID or credential",
    async (method) => {
      expect((await post()).status).toBe(201);
      const seen = new Set<string>();
      for (const id of [
        CONSENT_ID,
        "62b32f93-f989-4af5-906a-80d7c265141e",
        "not-a-uuid",
        "%E0%A4%A",
      ]) {
        for (const authorization of [
          undefined,
          "Bearer wrong",
          `Bearer ${TOKEN}`,
        ]) {
          const headers = new Headers({
            origin: ORIGIN,
            "access-control-request-method": "GET",
          });
          if (authorization) {
            headers.set("authorization", authorization);
          }
          const response = await dispatch(
            new Request(`https://worker.example.test/receipts/${id}`, {
              method,
              headers,
            }),
          );
          seen.add(
            JSON.stringify([
              response.status,
              [...response.headers],
              await response.text(),
            ]),
          );
        }
      }
      expect([...seen]).toEqual([
        JSON.stringify([
          405,
          [
            ["allow", "GET"],
            ["cache-control", "no-store"],
            ["content-type", "application/json; charset=utf-8"],
          ],
          '{"error":"Method not allowed."}',
        ]),
      ]);
    },
  );

  test("returns an empty trail for an unknown consent ID", async () => {
    const response = await get("62b32f93-f989-4af5-906a-80d7c265141e");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      consentId: "62b32f93-f989-4af5-906a-80d7c265141e",
      receipts: [],
    });
  });

  test("returns an ascending trail with only documented fields", async () => {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO consent_receipts
          (consent_id, host, revision, categories, ts, action, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        CONSENT_ID,
        "app.example.test",
        2,
        '{"analytics":false}',
        "2026-07-27T11:00:00.000Z",
        "withdraw",
        "2026-07-27T11:00:01.000Z",
      ),
      env.DB.prepare(
        `INSERT INTO consent_receipts
          (consent_id, host, revision, categories, ts, action, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        CONSENT_ID,
        "app.example.test",
        1,
        '{"analytics":true}',
        "2026-07-27T10:00:00.000Z",
        "consent",
        "2026-07-27T10:00:01.000Z",
      ),
    ]);

    const response = await get();
    const body = (await response.json()) as {
      receipts: Array<Record<string, unknown>>;
    };
    expect(response.status).toBe(200);
    expect(body.receipts.map((item) => item.revision)).toEqual([1, 2]);
    expect(Object.keys(body.receipts[0] ?? {}).sort()).toEqual([
      "action",
      "categories",
      "consentId",
      "host",
      "receivedAt",
      "revision",
      "ts",
    ]);
    for (const item of body.receipts) {
      expect(item).not.toHaveProperty("ip");
      expect(item).not.toHaveProperty("userAgent");
      expect(item).not.toHaveProperty("user_agent");
      expect(item).not.toHaveProperty("fingerprint");
      expect(item).not.toHaveProperty("region");
      expect(item).not.toHaveProperty("headers");
    }
  });
});

describe("failure logging", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const auditUrl = `https://worker.example.test/receipts/${CONSENT_ID}`;
  const requests = {
    "POST /receipt": () =>
      new Request("https://worker.example.test/receipt", {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify(receipt()),
      }),
    "GET /receipts/:consentId": () =>
      new Request(auditUrl, { headers: { authorization: `Bearer ${TOKEN}` } }),
  };

  test.each(Object.entries(requests))(
    "logs an unexpected %s failure without request or consent data",
    async (route, request) => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const response = await worker.fetch(
        request(),
        envWithFailingDb(
          new Error(
            `D1_ERROR: failed for ${CONSENT_ID} ${TOKEN} analytics: SQLITE_ERROR`,
          ),
        ),
      );
      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toEqual({
        error: "Internal server error.",
      });
      expect(log.mock.calls).toEqual([
        [
          {
            event: "libreconsent.worker-log.failure",
            operation: route,
            error: "Error",
            codes: ["D1_ERROR", "SQLITE_ERROR"],
          },
        ],
      ]);
    },
  );

  test("does not log stored categories quoted by a JSON parse error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const row = { categories: "SQLITE_X" };
    const statement = {
      bind: () => statement,
      all: async () => ({ results: [row] }),
    };
    const response = await worker.fetch(
      requests["GET /receipts/:consentId"](),
      envWithFailingDb(new Error("unused"), {
        DB: { prepare: () => statement },
      }),
    );
    expect(response.status).toBe(500);
    expect(log.mock.calls).toEqual([
      [
        {
          event: "libreconsent.worker-log.failure",
          operation: "GET /receipts/:consentId",
          error: "SyntaxError",
          codes: [],
        },
      ],
    ]);
  });

  test("does not log expected client errors", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await postRaw("{")).status).toBe(400);
    expect((await get(CONSENT_ID, "wrong-token")).status).toBe(401);
    expect(log).not.toHaveBeenCalled();
  });
});

describe("scheduled retention purge", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test.each([
    [
      "D1 fails",
      envWithFailingDb(new Error("D1_ERROR: no such table: SQLITE_ERROR")),
      "D1_ERROR: no such table: SQLITE_ERROR",
      ["D1_ERROR", "SQLITE_ERROR"],
    ],
    [
      "RETENTION_DAYS is invalid",
      envWithFailingDb(new Error("unused"), { RETENTION_DAYS: "0" }),
      "RETENTION_DAYS must be an integer from 1 to 3650.",
      [],
    ],
  ])(
    "logs and rethrows when %s so the cron run is marked failed",
    async (_name, failingEnv, message, codes) => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      await expect(
        worker.scheduled(
          createScheduledController({
            scheduledTime: Date.parse("2026-07-27T00:00:00.000Z"),
            cron: "0 0 * * *",
          }),
          failingEnv,
        ),
      ).rejects.toThrow(message);
      expect(log.mock.calls).toEqual([
        [
          {
            event: "libreconsent.worker-log.failure",
            operation: "scheduled purge",
            error: "Error",
            codes,
          },
        ],
      ]);
    },
  );

  test("uses scheduledTime and the configured retention period", async () => {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO consent_receipts
          (consent_id, host, revision, categories, ts, action, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        CONSENT_ID,
        "app.example.test",
        1,
        "{}",
        "2025-06-26T23:59:59.999Z",
        "consent",
        "2025-06-26T23:59:59.999Z",
      ),
      env.DB.prepare(
        `INSERT INTO consent_receipts
          (consent_id, host, revision, categories, ts, action, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        CONSENT_ID,
        "app.example.test",
        2,
        "{}",
        "2025-06-27T00:00:00.000Z",
        "change",
        "2025-06-27T00:00:00.000Z",
      ),
    ]);

    await worker.scheduled(
      createScheduledController({
        scheduledTime: Date.parse("2026-07-27T00:00:00.000Z"),
        cron: "0 0 * * *",
      }),
      env,
    );

    const rows = await env.DB.prepare(
      "SELECT received_at FROM consent_receipts ORDER BY received_at",
    ).all<{ received_at: string }>();
    expect(rows.results).toEqual([{ received_at: "2025-06-27T00:00:00.000Z" }]);
  });
});

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

describe("without Node.js compatibility", () => {
  test("serves the full receipt flow with both Node.js flags disabled", async () => {
    const worker = env.NO_NODE_WORKER;
    const probe = await worker.fetch("https://worker.example.test/__probe");
    await expect(probe.json()).resolves.toEqual({
      process: "undefined",
      Buffer: "undefined",
      nodeBuiltin: false,
    });

    const stored = await worker.fetch("https://worker.example.test/receipt", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify(receipt()),
    });
    expect(stored.status).toBe(201);

    const audit = await worker.fetch(
      `https://worker.example.test/receipts/${CONSENT_ID}`,
      { headers: { authorization: `Bearer ${TOKEN}` } },
    );
    expect(audit.status).toBe(200);
    await expect(audit.json()).resolves.toMatchObject({
      consentId: CONSENT_ID,
      receipts: [{ consentId: CONSENT_ID, action: "consent" }],
    });
  });
});
