import test from "node:test";
import assert from "node:assert/strict";

import {
  FallbackSearchItemBase,
  createQuickInsertBridge,
  detectCompendiumSearchItemBase,
} from "../src/quick-insert-bridge.mjs";

class FakeCompendiumSearchItem {
  constructor(pack, item) {
    this.package = pack.collection;
    this.packageName = pack.metadata.label;
    this.packageId = pack.metadata.id;
    this.documentType = pack.metadata.type;
    this.id = item._id;
    this.name = item.name;
    this.uuid = `Compendium.${pack.collection}.${item._id}`;
  }
}

function makeSearchLib(rows) {
  return {
    index: { everything: [...rows] },
    addItem(item) {
      this.index.everything.push({ item });
    },
    removeItem(uuid) {
      this.index.everything = this.index.everything.filter(row => row.item.uuid !== uuid);
    },
  };
}

function makeSpec(id, name, revisionKey = "r1") {
  return {
    id,
    uuid: `Compendium.neptunium.spells.Item.${id}`,
    name,
    originalName: "Fireball",
    documentType: "Item",
    subType: "spell",
    img: "icons/fire.png",
    collection: "neptunium.spells",
    packName: "spells",
    packLabel: "Neptunium Spells",
    system: { level: 3, school: "evo" },
    flags: { babele: { originalName: "Fireball" } },
    revisionKey,
    getDragData: () => ({ type: "Item", uuid: `Compendium.neptunium.spells.Item.${id}`, neptunium: true }),
    getIcon: () => "<i>icon</i>",
    getJournalLink: () => name,
    getScript: () => `open("${id}")`,
    getTagline: () => "PHB'14",
    getTooltip: () => `${name} · PHB'14`,
    show: async () => ({ shown: id }),
    get: async () => ({ id }),
  };
}

test("detectCompendiumSearchItemBase ignores foreign __virtualBridge subclasses", () => {
  class ForeignVirtualItem extends FakeCompendiumSearchItem {
    constructor(pack, item) {
      super(pack, item);
      this.__virtualBridge = true;
      this.coldFish = true;
    }
  }

  const foreignItem = new ForeignVirtualItem(
    { collection: "frost.spells", metadata: { id: "frost.spells", label: "Frost", type: "Item" } },
    { _id: "f1", name: "Frost" },
  );
  const nativeItem = new FakeCompendiumSearchItem(
    { collection: "dnd5e.spells", metadata: { id: "dnd5e.spells", label: "Spells", type: "Item" } },
    { _id: "n1", name: "Fireball" },
  );

  const searchLib = makeSearchLib([{ item: foreignItem }, { item: nativeItem }]);
  const detected = detectCompendiumSearchItemBase(searchLib, { markerProp: "neptunium" });
  assert.equal(detected, FakeCompendiumSearchItem);

  const onlyForeign = makeSearchLib([{ item: foreignItem }]);
  assert.equal(detectCompendiumSearchItemBase(onlyForeign, { markerProp: "neptunium" }), null);
});

test("createQuickInsertBridge handles incremental sync, revision updates, searchLib rebuilds, and fallback", async () => {
  const nativeRow = {
    item: new FakeCompendiumSearchItem(
      { collection: "dnd5e.spells", metadata: { id: "dnd5e.spells", label: "Spells", type: "Item" } },
      { _id: "n1", name: "Native" },
    ),
  };
  let activeSearchLib = makeSearchLib([nativeRow]);

  const bridge = createQuickInsertBridge({
    markerProp: "neptunium",
    getQuickInsert: () => ({ hasIndex: true, searchLib: activeSearchLib }),
  });

  // 1. Initial sync injects items inheriting FakeCompendiumSearchItem
  assert.equal(bridge.syncSpecs([makeSpec("sp1", "火球术", "zh"), makeSpec("sp2", "飞弹", "zh")]), 2);
  assert.equal(bridge.getInjectedCount(), 2);
  assert.equal(bridge.hasPreparedSpecs(), true);

  const injected1 = activeSearchLib.index.everything.map(r => r.item).filter(i => i.neptunium);
  assert.equal(injected1.length, 2);
  assert.equal(injected1[0] instanceof FakeCompendiumSearchItem, true);
  assert.equal(injected1[0].__virtualBridge, true);
  assert.equal(injected1[0].name, "火球术");
  assert.deepEqual(await injected1[0].show(), { shown: "sp1" });
  assert.equal(injected1[0].tagline, "PHB'14");

  // 2. Updating revisionKey for same UUID replaces the item in place cleanly
  assert.equal(bridge.syncSpecs([makeSpec("sp1", "火球术 Fireball", "bilingual")]), 1);
  const injected2 = activeSearchLib.index.everything.map(r => r.item).filter(i => i.neptunium);
  assert.equal(injected2.length, 1);
  assert.equal(injected2[0].name, "火球术 Fireball");

  // 3. Rebuilding searchLib triggers synchronous re-injection via reapply()
  activeSearchLib = makeSearchLib([nativeRow]);
  assert.equal(bridge.reapply({ hasIndex: true, searchLib: activeSearchLib }), 1);
  assert.equal(activeSearchLib.index.everything.filter(r => r.item.neptunium).length, 1);

  // 4. In-place clearing of everything also re-applies cleanly
  activeSearchLib.index.everything = [nativeRow];
  assert.equal(bridge.reapply(), 1);
  assert.equal(activeSearchLib.index.everything.filter(r => r.item.neptunium).length, 1);

  // 5. Fallback base works when no native CompendiumSearchItem exists
  const emptyLib = makeSearchLib([]);
  const fallbackBridge = createQuickInsertBridge({
    markerProp: "coldFish",
    getQuickInsert: () => ({ hasIndex: true, searchLib: emptyLib }),
  });
  assert.equal(fallbackBridge.syncSpecs([makeSpec("sp3", "Fallback", "en")]), 1);
  assert.equal(emptyLib.index.everything[0].item instanceof FallbackSearchItemBase, true);

  // 6. Clear removes all injected items
  assert.equal(bridge.clear(), 0);
  assert.equal(bridge.hasPreparedSpecs(), false);
  assert.equal(activeSearchLib.index.everything.filter(r => r.item.neptunium).length, 0);
});
