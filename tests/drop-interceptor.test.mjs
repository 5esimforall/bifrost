import test from "node:test";
import assert from "node:assert/strict";

import { installDocumentDropInterceptor } from "../src/drop-interceptor.mjs";

test("installDocumentDropInterceptor is idempotent and chains multiple providers cleanly", async () => {
  const nativeCalls = [];

  class MockItem {
    static tag = "MockItemCtor";
    static async fromDropData(data, options) {
      nativeCalls.push({ cls: this.tag, data, options });
      return { native: true, uuid: data.uuid };
    }
  }

  // First provider: Cold Fish
  const wrapped1 = installDocumentDropInterceptor({
    symbolKey: "coldFish.wrappedFromDropData",
    documentTypes: ["Item"],
    getTargets: () => [MockItem],
    match: data => (data?.coldFish ? { uuid: data.uuid } : null),
    handle: async ({ matched, DocumentClass }) => ({
      provider: "cold-fish",
      uuid: matched.uuid,
      ctorTag: DocumentClass.tag,
    }),
  });
  assert.equal(wrapped1, 1);

  // Idempotent re-install does not wrap again
  assert.equal(
    installDocumentDropInterceptor({
      symbolKey: "coldFish.wrappedFromDropData",
      documentTypes: ["Item"],
      getTargets: () => [MockItem],
      match: () => null,
      handle: async () => null,
    }),
    0,
  );

  // Second provider: Neptunium chains on top of Cold Fish without colliding
  const wrapped2 = installDocumentDropInterceptor({
    symbolKey: "neptunium.wrappedFromDropData",
    documentTypes: ["Item"],
    getTargets: () => [MockItem],
    match: data => (data?.neptunium ? { key: data.key } : null),
    handle: async ({ matched, DocumentClass }) => ({
      provider: "neptunium",
      key: matched.key,
      ctorTag: DocumentClass.tag,
    }),
  });
  assert.equal(wrapped2, 1);

  assert.deepEqual(await MockItem.fromDropData({ neptunium: true, key: "spell|phb|fireball" }), {
    provider: "neptunium",
    key: "spell|phb|fireball",
    ctorTag: "MockItemCtor",
  });
  assert.deepEqual(await MockItem.fromDropData({ coldFish: true, uuid: "Compendium.a.b.Item.1" }), {
    provider: "cold-fish",
    uuid: "Compendium.a.b.Item.1",
    ctorTag: "MockItemCtor",
  });
  assert.deepEqual(await MockItem.fromDropData({ uuid: "Compendium.dnd5e.spells.Item.native" }, { foo: 1 }), {
    native: true,
    uuid: "Compendium.dnd5e.spells.Item.native",
  });
  assert.equal(nativeCalls.length, 1);
  assert.equal(nativeCalls[0].cls, "MockItemCtor");
});
