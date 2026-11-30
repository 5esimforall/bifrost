// @ts-check

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SHARED_SOURCE_FILES = Object.freeze([
  "lru-cache.mjs",
  "quick-insert-bridge.mjs",
  "truesight-pack-bridge.mjs",
  "drop-interceptor.mjs",
]);

export const DEFAULT_SOURCE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const TYPES_IMPORT_RE = /import\((['"])\.\.\/types\/bridge\.d\.ts\1\)/g;

/**
 * Compute normalized POSIX relative import path from `sharedDirRel` to `typesFileRel`.
 * @param {string} sharedDirRel
 * @param {string} typesFileRel
 * @returns {string}
 */
function computeTypesImportPath(sharedDirRel, typesFileRel) {
  const fromPosix = sharedDirRel.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const toPosix = typesFileRel.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const rel = posix.relative(fromPosix, toPosix);
  return rel.startsWith(".") ? rel : `./${rel}`;
}

/**
 * Sync or drift-check shared bridge files and pure structural type definitions into a consumer module.
 * @param {{
 *   sourceRoot?: string,
 *   consumerRoot: string,
 *   sharedDirRel?: string,
 *   typesFileRel?: string,
 *   files?: readonly string[],
 *   check?: boolean,
 * }} options
 * @returns {Promise<{ updated: string[], checked: string[] }>}
 */
export async function syncVirtualBridge({
  sourceRoot = DEFAULT_SOURCE_ROOT,
  consumerRoot,
  sharedDirRel = "module/scripts/shared",
  typesFileRel = "types/shared/virtual-bridge.d.ts",
  files = SHARED_SOURCE_FILES,
  check = false,
}) {
  if (!consumerRoot) {
    throw new Error("syncVirtualBridge requires consumerRoot");
  }

  const typesImportRel = computeTypesImportPath(sharedDirRel, typesFileRel);
  /** @type {Array<{ target: string, content: string }>} */
  const planned = [];

  const typesSource = await readFile(join(sourceRoot, "types", "bridge.d.ts"), "utf8");
  const typesGenerated =
    "// Generated from fvtt-virtual-bridge/types/bridge.d.ts. Edit the source, then run pnpm run sync:shared.\n"
    + typesSource;
  planned.push({
    target: join(consumerRoot, typesFileRel),
    content: typesGenerated,
  });

  for (const file of files) {
    const source = await readFile(join(sourceRoot, "src", file), "utf8");
    const rewritten = source.replace(TYPES_IMPORT_RE, `import($1${typesImportRel}$1)`);
    const generated =
      `// Generated from fvtt-virtual-bridge/src/${file}. Edit the source, then run pnpm run sync:shared.\n`
      + rewritten;
    planned.push({
      target: join(consumerRoot, sharedDirRel, file),
      content: generated,
    });
  }

  /** @type {string[]} */
  const stale = [];
  /** @type {string[]} */
  const updated = [];
  /** @type {string[]} */
  const checked = [];

  for (const { target, content } of planned) {
    checked.push(target);
    const actual = await readFile(target, "utf8").catch(() => null);
    if (check) {
      if (actual !== content) {
        stale.push(target);
      }
    } else if (actual !== content) {
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, "utf8");
      updated.push(target);
    }
  }

  if (check && stale.length > 0) {
    throw new Error(
      `Stale shared virtual-bridge files (${stale.join(", ")}); run pnpm run sync:shared`,
    );
  }

  return { updated, checked };
}
