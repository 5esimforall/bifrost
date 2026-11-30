import test from "node:test";
import assert from "node:assert/strict";

import { createTruesightPackBridge } from "../src/truesight-pack-bridge.mjs";

test("createTruesightPackBridge registers publications before packs and supports dynamic visibility", async () => {
  const calls = [];
  let visible = true;

  const fakeCatalog = {
    registerPublications(id, pubs) {
      calls.push(["registerPublications", id, pubs]);
    },
    unregisterPublications(id) {
      calls.push(["unregisterPublications", id]);
    },
    registerPackProvider(id, packMap) {
      calls.push(["registerPackProvider", id, packMap]);
      return () => true;
    },
    unregisterPackProvider(id) {
      calls.push(["unregisterPackProvider", id]);
      return true;
    },
  };

  const bridge = createTruesightPackBridge({
    providerId: "neptunium",
    getTruesightCatalog: () => fakeCatalog,
  });

  const indexMap = new Map([["id1", { _id: "id1", name: "Fireball" }]]);
  const res = bridge.sync({
    enabled: true,
    publications: [{ id: "neptunium:brew", label: "BREW", title: "Home Brew" }],
    packs: [
      {
        collection: "neptunium.spells",
        documentName: "Item",
        title: "Neptunium Spells",
        isVisible: () => visible,
        metadata: {
          id: "neptunium.spells",
          name: "spells",
          label: "Neptunium Spells",
          type: "Item",
          packageType: "module",
          packageName: "neptunium",
        },
        index: indexMap,
        getDocument: async docId => (docId === "id1" ? { name: "Fireball", loaded: true } : null),
      },
    ],
  });

  assert.deepEqual(res, { registered: true, publicationCount: 1 });
  assert.equal(calls[0][0], "registerPublications");
  assert.equal(calls[1][0], "registerPackProvider");

  const packMap = calls[1][2];
  assert.equal(packMap instanceof Map, true);
  const pack = packMap.get("neptunium.spells");
  assert.equal(pack.visible, true);
  visible = false;
  assert.equal(pack.visible, false);
  assert.equal(await pack.getIndex(), indexMap);
  assert.deepEqual(await pack.getDocument("id1"), { name: "Fireball", loaded: true });
  assert.equal(await pack.getDocument("missing"), null);

  // Disabled unregisters provider and publications
  const offRes = bridge.sync({ enabled: false, packs: [], publications: [] });
  assert.deepEqual(offRes, { registered: false, publicationCount: 0 });
  assert.equal(calls.at(-2)[0], "unregisterPackProvider");
  assert.equal(calls.at(-1)[0], "unregisterPublications");

  // Safe no-op when Truesight is inactive/missing
  const noopBridge = createTruesightPackBridge({
    providerId: "neptunium",
    getTruesightCatalog: () => undefined,
  });
  assert.deepEqual(noopBridge.sync({ enabled: true, packs: [] }), { registered: false, publicationCount: 0 });
  noopBridge.clear();
});

test("createTruesightPackBridge propagates valid delivery tiers without mutating caller metadata", () => {
  const registeredPacks = [];
  const fakeCatalog = {
    registerPublications() {},
    unregisterPublications() {},
    registerPackProvider(_id, packMap) {
      registeredPacks.push(packMap);
      return () => true;
    },
    unregisterPackProvider() {
      return true;
    },
  };
  const bridge = createTruesightPackBridge({
    providerId: "test-delivery",
    getTruesightCatalog: () => fakeCatalog,
  });

  const coldMeta = {
    id: "cold-mod.spells",
    name: "spells",
    label: "Cold Spells",
    type: "Item",
    flags: { dnd5e: { sourceBook: "PHB" } },
  };
  const fallbackMeta = {
    id: "np.spells",
    name: "spells",
    label: "NP Spells",
    type: "Item",
  };
  const invalidMeta = {
    id: "hot.spells",
    name: "spells",
    label: "Hot Spells",
    type: "Item",
    flags: { custom: true },
  };

  bridge.sync({
    enabled: true,
    packs: [
      {
        collection: "cold-mod.spells",
        documentName: "Item",
        title: "Cold Spells",
        isVisible: () => true,
        delivery: "cold",
        metadata: coldMeta,
        index: new Map(),
      },
      {
        collection: "np.spells",
        documentName: "Item",
        title: "NP Spells",
        isVisible: () => true,
        delivery: "fallback",
        metadata: fallbackMeta,
        index: new Map(),
      },
      {
        collection: "hot.spells",
        documentName: "Item",
        title: "Hot Spells",
        isVisible: () => true,
        delivery: /** @type {any} */ ("invalid"),
        metadata: invalidMeta,
        index: new Map(),
      },
    ],
  });

  const map = registeredPacks[0];
  assert.equal(map.get("cold-mod.spells").metadata.flags.truesight.delivery, "cold");
  assert.deepEqual(map.get("cold-mod.spells").metadata.flags.dnd5e, { sourceBook: "PHB" });
  assert.equal(coldMeta.flags.truesight, undefined);

  assert.equal(map.get("np.spells").metadata.flags.truesight.delivery, "fallback");
  assert.equal("flags" in fallbackMeta, false);

  assert.equal(map.get("hot.spells").metadata, invalidMeta);
  assert.equal(invalidMeta.flags.custom, true);
});
