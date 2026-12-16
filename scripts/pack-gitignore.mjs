#!/usr/bin/env node
// npm omits .gitignore files when packing a tarball. Before packing, copy starter/.gitignore
// to starter/_gitignore so the CLI restores .gitignore inside the user's new folder.
import { existsSync, copyFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const mode = process.argv[2];
if (mode !== "add" && mode !== "remove") {
  console.error("usage: node scripts/pack-gitignore.mjs add | remove");
  process.exit(2);
}
const starter = fileURLToPath(new URL("../starter/", import.meta.url));
const from = join(starter, ".gitignore");
const packed = join(starter, "_gitignore");

if (mode === "add" && existsSync(from)) {
  copyFileSync(from, packed);
} else if (mode === "remove" && existsSync(packed)) {
  rmSync(packed);
}
