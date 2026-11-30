import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SHARED_SOURCE_FILES, syncVirtualBridge } from "../tools/sync.mjs";

test("syncVirtualBridge copies files, rewrites type paths, and detects drift cleanly", async () => {
  const consumerRoot = await mkdtemp(join(tmpdir(), "fvtt-vb-sync-"));
  try {
    const first = await syncVirtualBridge({ consumerRoot });
    assert.equal(first.updated.length, SHARED_SOURCE_FILES.length + 1);

    const qiSynced = await readFile(join(consumerRoot, "module/scripts/shared/quick-insert-bridge.mjs"), "utf8");
    assert.match(qiSynced, /^\/\/ Generated from fvtt-virtual-bridge\/src\/quick-insert-bridge\.mjs\./);
    assert.match(qiSynced, /import\('\.\.\/\.\.\/\.\.\/types\/shared\/virtual-bridge\.d\.ts'\)/);
    assert.doesNotMatch(qiSynced, /import\(['"]\.\.\/types\/bridge\.d\.ts['"]\)/);

    const typesSynced = await readFile(join(consumerRoot, "types/shared/virtual-bridge.d.ts"), "utf8");
    assert.match(typesSynced, /export interface QuickInsertBridge/);

    // Check passes when synced
    await syncVirtualBridge({ consumerRoot, check: true });

    // Check throws when a consumer file drifts
    const targetFile = join(consumerRoot, "module/scripts/shared/lru-cache.mjs");
    await writeFile(targetFile, "// drifted\n", "utf8");
    await assert.rejects(
      () => syncVirtualBridge({ consumerRoot, check: true }),
      /Stale shared virtual-bridge files/,
    );
  } finally {
    await rm(consumerRoot, { recursive: true, force: true });
  }
});
