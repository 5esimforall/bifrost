// @ts-check

import { execFileSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Recursively yield all file paths under `dir`.
 * @param {string} dir
 * @returns {AsyncGenerator<string>}
 */
async function* walkFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walkFiles(full);
    } else if (entry.isFile()) {
      yield full;
    }
  }
}

let count = 0;
for (const subdir of ["src", "tools", "tests"]) {
  for await (const filePath of walkFiles(join(root, subdir))) {
    if (filePath.endsWith(".mjs")) {
      execFileSync(process.execPath, ["--check", filePath], { stdio: "inherit" });
      count += 1;
    }
  }
}

console.log(`Checked syntax for ${count} JavaScript files in fvtt-virtual-bridge`);
