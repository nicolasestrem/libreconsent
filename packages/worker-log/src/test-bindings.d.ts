// SPDX-License-Identifier: MIT
import type { D1Migration } from "cloudflare:test";

declare global {
  interface Env {
    TEST_MIGRATIONS: D1Migration[];
    NO_NODE_WORKER: Fetcher;
  }

  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
      NO_NODE_WORKER: Fetcher;
    }
  }
}
