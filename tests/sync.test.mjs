import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SHARED_SOURCE_FILES, syncBifrost } from "../tools/sync.mjs";

test("syncBifrost copies files, rewrites type paths, and detects drift cleanly", async () => {
  const consumerRoot = await mkdtemp(join(tmpdir(), "bifrost-sync-"));
  try {
    const first = await syncBifrost({ consumerRoot });
    assert.equal(first.updated.length, SHARED_SOURCE_FILES.length + 1);

    const qiSynced = await readFile(join(consumerRoot, "module/scripts/shared/quick-insert-bridge.mjs"), "utf8");
    assert.match(qiSynced, /^\/\/ Generated from bifrost\/src\/quick-insert-bridge\.mjs\./);
    assert.match(qiSynced, /import\('\.\.\/\.\.\/\.\.\/types\/shared\/bifrost\.d\.ts'\)/);
    assert.doesNotMatch(qiSynced, /import\(['"]\.\.\/types\/bifrost\.d\.ts['"]\)/);

    const typesSynced = await readFile(join(consumerRoot, "types/shared/bifrost.d.ts"), "utf8");
    assert.match(typesSynced, /export interface QuickInsertBridge/);

    // Check passes when synced
    await syncBifrost({ consumerRoot, check: true });

    // Check throws when a consumer file drifts
    const targetFile = join(consumerRoot, "module/scripts/shared/lru-cache.mjs");
    await writeFile(targetFile, "// drifted\n", "utf8");
    await assert.rejects(
      () => syncBifrost({ consumerRoot, check: true }),
      /Stale shared bifrost files/,
    );
  } finally {
    await rm(consumerRoot, { recursive: true, force: true });
  }
});
