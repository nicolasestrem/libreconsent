// SPDX-License-Identifier: MIT
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const OUTSIDE_SECRET = "TOP_SECRET_OUTSIDE";

/**
 * Create a temporary static root holding one directory link that escapes it
 * and one that stays inside, for the static-server containment tests.
 *
 * The links use the `junction` type, which Windows allows without elevation
 * or Developer Mode and every other platform treats as an ordinary directory
 * symlink. The tests built on this therefore run everywhere and never skip.
 *
 * @param {string} rootName Directory name of the served root.
 * @returns {{ sandbox: string, root: string, cleanup: () => void }}
 */
export function createLinkedRoot(rootName = "root") {
  const sandbox = mkdtempSync(path.join(tmpdir(), "libreconsent-links-"));
  const root = path.join(sandbox, rootName);
  const outside = path.join(sandbox, "outside");
  const inside = path.join(root, "inside");
  mkdirSync(outside);
  mkdirSync(inside, { recursive: true });
  writeFileSync(path.join(outside, "file.txt"), OUTSIDE_SECRET);
  writeFileSync(path.join(inside, "file.txt"), "inside ok");
  symlinkSync(outside, path.join(root, "escape-link"), "junction");
  symlinkSync(inside, path.join(root, "internal-link"), "junction");
  return {
    sandbox,
    root,
    cleanup: () => rmSync(sandbox, { force: true, recursive: true }),
  };
}
