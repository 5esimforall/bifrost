import test from "node:test";
import assert from "node:assert/strict";

import {
  collectLibWrapperDropTargets,
  getActiveLibWrapper,
  installDocumentDropInterceptor,
} from "../src/drop-interceptor.mjs";

const LIB_WRAPPER_PROVIDERS_KEY = Symbol.for("bifrost.dropInterceptor.libWrapperProviders");
const WRAPPER_TYPE_ORDER = { WRAPPER: 1, MIXED: 2, OVERRIDE: 3 };

/**
 * Run `fn` with temporary Foundry-like globals, restoring the previous values afterwards.
 * @param {Record<string | symbol, unknown>} globals
 * @param {() => Promise<void> | void} fn
 */
async function withGlobals(globals, fn) {
  const keys = Reflect.ownKeys(globals);
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const key of keys) {
    Object.defineProperty(globalThis, key, { value: globals[key], configurable: true, writable: true });
  }
  try {
    await fn();
  } finally {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
}

/**
 * Minimal libWrapper model: resolves dotted targets from `globalThis`, keeps one wrapper chain per owner
 * (WRAPPER before MIXED, later registrations outermost), resolves inherited originals at call time,
 * rejects duplicate registrations per package, and records any direct assignment over a wrapped method.
 */
function createFakeLibWrapper() {
  const registrations = [];
  const ignoredConflicts = [];
  const directAssignments = [];
  /** @type {Map<object, { entries: Array<{ packageId: string, fn: Function, type: string, seq: number }> }>} */
  const chains = new Map();
  let seq = 0;

  return {
    registrations,
    ignoredConflicts,
    directAssignments,
    register(packageId, target, fn, type = "MIXED") {
      const path = target.split(".");
      const method = path.pop();
      const owner = path.reduce((scope, key) => scope?.[key], globalThis);
      if (!owner) throw new Error(`Could not find target '${target}'`);

      let chain = chains.get(owner);
      if (!chain) {
        const own = Object.getOwnPropertyDescriptor(owner, method);
        const ownOriginal = own?.value;
        chain = { entries: [] };
        const entries = chain.entries;
        const dispatch = function libWrapperDispatch(...args) {
          const cls = this;
          const callAt = (index, callArgs) => {
            const entry = entries[index];
            if (!entry) {
              const original = ownOriginal ?? Object.getPrototypeOf(owner)[method];
              return original.apply(cls, callArgs);
            }
            return entry.fn.call(cls, (...nextArgs) => callAt(index + 1, nextArgs), ...callArgs);
          };
          return callAt(0, args);
        };
        Object.defineProperty(owner, method, {
          configurable: true,
          get: () => dispatch,
          set: value => directAssignments.push({ target, value }),
        });
        chains.set(owner, chain);
      }
      if (chain.entries.some(entry => entry.packageId === packageId)) {
        throw new Error(`A wrapper for '${target}' has already been registered by ${packageId}`);
      }
      chain.entries.push({ packageId, fn, type, seq: seq++ });
      chain.entries.sort((a, b) => WRAPPER_TYPE_ORDER[a.type] - WRAPPER_TYPE_ORDER[b.type] || b.seq - a.seq);
      registrations.push({ packageId, target, type });
      return registrations.length;
    },
    ignore_conflicts(packageId, ignoreIds, targets) {
      ignoredConflicts.push({ packageId, ignoreIds: [...ignoreIds], targets: [...targets] });
    },
  };
}

function makeFoundryClasses(nativeCalls) {
  class BaseItem {
    static tag = "BaseItem";
    static get implementation() {
      return globalThis.CONFIG?.Item?.documentClass;
    }
    static async fromDropData(data, options) {
      nativeCalls.push({ cls: this.tag, data, options });
      return { native: true, uuid: data.uuid, cls: this.tag };
    }
  }
  class SystemItem extends BaseItem {
    static tag = "SystemItem";
  }
  class BaseActor {
    static tag = "BaseActor";
    static async fromDropData(data) {
      nativeCalls.push({ cls: this.tag, data });
      return { native: true, uuid: data.uuid, cls: this.tag };
    }
  }
  return {
    BaseItem,
    SystemItem,
    BaseActor,
    globals: {
      CONFIG: { Item: { documentClass: SystemItem }, Actor: { documentClass: BaseActor } },
      Item: BaseItem,
      Actor: BaseActor,
    },
  };
}

function coldFishProvider(overrides = {}) {
  return {
    symbolKey: "coldFish.wrappedFromDropData",
    packageId: "cold-fish",
    documentTypes: ["Item", "Actor"],
    match: data => (data?.coldFish ? { uuid: data.uuid } : null),
    handle: async ({ matched, DocumentClass }) => ({ provider: "cold-fish", uuid: matched.uuid, ctorTag: DocumentClass.tag }),
    ...overrides,
  };
}

function neptuniumProvider(overrides = {}) {
  return {
    symbolKey: "neptunium.wrappedFromDropData",
    packageId: "neptunium",
    documentTypes: ["Item", "Actor"],
    match: data => (data?.neptunium ? { key: data.key } : null),
    handle: async ({ matched, DocumentClass }) => ({ provider: "neptunium", key: matched.key, ctorTag: DocumentClass.tag }),
    ...overrides,
  };
}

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
  const wrapped1 = installDocumentDropInterceptor(coldFishProvider({
    documentTypes: ["Item"],
    getTargets: () => [MockItem],
  }));
  assert.equal(wrapped1, 1);

  // Idempotent re-install does not wrap again
  assert.equal(
    installDocumentDropInterceptor(coldFishProvider({
      documentTypes: ["Item"],
      getTargets: () => [MockItem],
      match: () => null,
      handle: async () => null,
    })),
    0,
  );

  // Second provider: Neptunium chains on top of Cold Fish without colliding
  const wrapped2 = installDocumentDropInterceptor(neptuniumProvider({
    documentTypes: ["Item"],
    getTargets: () => [MockItem],
  }));
  assert.equal(wrapped2, 1);
  assert.equal(MockItem.fromDropData.name, "bifrostFromDropData");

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
  assert.deepEqual(nativeCalls[0].options, { foo: 1 });
});

test("installDocumentDropInterceptor rejects a missing symbolKey or packageId", () => {
  assert.throws(
    () => installDocumentDropInterceptor(coldFishProvider({ symbolKey: " " })),
    /non-empty symbolKey/,
  );
  assert.throws(
    () => installDocumentDropInterceptor(coldFishProvider({ packageId: undefined })),
    /calling module packageId/,
  );
});

test("getActiveLibWrapper returns the API only while the lib-wrapper module is active", async () => {
  const api = { register() {} };
  assert.equal(getActiveLibWrapper(), undefined);

  await withGlobals({ game: { modules: new Map([["lib-wrapper", { active: false }]]) }, libWrapper: api }, () => {
    assert.equal(getActiveLibWrapper(), undefined);
  });
  await withGlobals({ game: { modules: new Map() }, libWrapper: api }, () => {
    assert.equal(getActiveLibWrapper(), undefined);
  });
  await withGlobals({ game: { modules: new Map([["lib-wrapper", { active: true }]]) } }, () => {
    assert.equal(getActiveLibWrapper(), undefined);
  });
  await withGlobals({ game: { modules: new Map([["lib-wrapper", { active: true }]]) }, libWrapper: api }, () => {
    assert.equal(getActiveLibWrapper(), api);
  });
});

test("collectLibWrapperDropTargets addresses the configured class and a distinct core base class", async () => {
  const { BaseItem, SystemItem, BaseActor, globals } = makeFoundryClasses([]);
  await withGlobals(globals, () => {
    assert.deepEqual(collectLibWrapperDropTargets("Item"), [
      { target: "CONFIG.Item.documentClass.fromDropData", DocumentClass: SystemItem },
      { target: "Item.fromDropData", DocumentClass: BaseItem },
    ]);
    assert.deepEqual(collectLibWrapperDropTargets("Actor"), [
      { target: "CONFIG.Actor.documentClass.fromDropData", DocumentClass: BaseActor },
    ]);
    assert.deepEqual(collectLibWrapperDropTargets("Folder"), []);
  });
  assert.deepEqual(collectLibWrapperDropTargets("Item"), []);
});

test("with libWrapper active, providers register MIXED wrappers per class and chain without reassigning fromDropData", async () => {
  const nativeCalls = [];
  const { BaseItem, SystemItem, BaseActor, globals } = makeFoundryClasses(nativeCalls);
  const libWrapper = createFakeLibWrapper();
  const libWrapperSeen = [];

  await withGlobals({ ...globals, [LIB_WRAPPER_PROVIDERS_KEY]: undefined }, async () => {
    // A third-party WRAPPER registered through `Item.implementation` (as Moulinette does) shares the
    // configured class chain and stays outermost.
    libWrapper.register("moulinette", "Item.implementation.fromDropData", async function (wrapped, data, options) {
      libWrapperSeen.push(data);
      return wrapped(data, options);
    }, "WRAPPER");

    assert.equal(installDocumentDropInterceptor(coldFishProvider({ getLibWrapper: () => libWrapper })), 3);
    assert.equal(
      installDocumentDropInterceptor(coldFishProvider({ getLibWrapper: () => libWrapper })),
      0,
      "re-installing the same provider registers nothing new",
    );
    assert.equal(installDocumentDropInterceptor(neptuniumProvider({ getLibWrapper: () => libWrapper })), 3);

    assert.deepEqual(libWrapper.registrations, [
      { packageId: "moulinette", target: "Item.implementation.fromDropData", type: "WRAPPER" },
      { packageId: "cold-fish", target: "CONFIG.Item.documentClass.fromDropData", type: "MIXED" },
      { packageId: "cold-fish", target: "Item.fromDropData", type: "MIXED" },
      { packageId: "cold-fish", target: "CONFIG.Actor.documentClass.fromDropData", type: "MIXED" },
      { packageId: "neptunium", target: "CONFIG.Item.documentClass.fromDropData", type: "MIXED" },
      { packageId: "neptunium", target: "Item.fromDropData", type: "MIXED" },
      { packageId: "neptunium", target: "CONFIG.Actor.documentClass.fromDropData", type: "MIXED" },
    ]);
    assert.deepEqual(libWrapper.directAssignments, []);
    assert.deepEqual(libWrapper.ignoredConflicts, [{
      packageId: "neptunium",
      ignoreIds: ["cold-fish"],
      targets: [
        "CONFIG.Item.documentClass.fromDropData",
        "Item.fromDropData",
        "CONFIG.Actor.documentClass.fromDropData",
      ],
    }]);
    assert.deepEqual([...globalThis[LIB_WRAPPER_PROVIDERS_KEY]], ["cold-fish", "neptunium"]);

    // Each provider handles only its own payloads, whichever sits outermost in the chain.
    assert.deepEqual(await SystemItem.fromDropData({ neptunium: true, key: "spell|phb|fireball" }), {
      provider: "neptunium",
      key: "spell|phb|fireball",
      ctorTag: "SystemItem",
    });
    assert.deepEqual(await SystemItem.fromDropData({ coldFish: true, uuid: "Compendium.a.b.Item.1" }), {
      provider: "cold-fish",
      uuid: "Compendium.a.b.Item.1",
      ctorTag: "SystemItem",
    });
    // Callers that use the core base class directly are intercepted too.
    assert.deepEqual(await BaseItem.fromDropData({ neptunium: true, key: "spell|xphb|shield" }), {
      provider: "neptunium",
      key: "spell|xphb|shield",
      ctorTag: "BaseItem",
    });
    assert.deepEqual(await BaseActor.fromDropData({ coldFish: true, uuid: "Compendium.a.b.Actor.2" }), {
      provider: "cold-fish",
      uuid: "Compendium.a.b.Actor.2",
      ctorTag: "BaseActor",
    });

    // Non-matching data passes through every provider to the original implementation.
    assert.deepEqual(await SystemItem.fromDropData({ uuid: "Compendium.dnd5e.spells.Item.native" }, { foo: 1 }), {
      native: true,
      uuid: "Compendium.dnd5e.spells.Item.native",
      cls: "SystemItem",
    });
    assert.deepEqual(await BaseActor.fromDropData({ uuid: "Actor.native" }), {
      native: true,
      uuid: "Actor.native",
      cls: "BaseActor",
    });
    assert.deepEqual(nativeCalls.map(call => call.cls), ["SystemItem", "BaseActor"]);
    assert.deepEqual(nativeCalls[0].options, { foo: 1 });
    assert.equal(libWrapperSeen.length, 3, "the outer WRAPPER sees every drop routed through the configured Item class");
  });
});

test("with libWrapper active, a target libWrapper refuses falls back to a direct chain-safe wrapper", async () => {
  const nativeCalls = [];
  const { SystemItem, BaseActor, globals } = makeFoundryClasses(nativeCalls);
  const libWrapper = createFakeLibWrapper();
  const refusingLibWrapper = {
    register(packageId, target, fn, type) {
      if (target === "CONFIG.Actor.documentClass.fromDropData") throw new Error("target refused");
      return libWrapper.register(packageId, target, fn, type);
    },
  };
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);

  try {
    await withGlobals({ ...globals, [LIB_WRAPPER_PROVIDERS_KEY]: undefined }, async () => {
      const provider = neptuniumProvider({ getLibWrapper: () => refusingLibWrapper });
      assert.equal(installDocumentDropInterceptor(provider), 3);
      assert.equal(installDocumentDropInterceptor(provider), 0);

      assert.deepEqual(libWrapper.registrations.map(entry => entry.target), [
        "CONFIG.Item.documentClass.fromDropData",
        "Item.fromDropData",
      ]);
      assert.equal(warnings.length, 1);
      assert.match(String(warnings[0][0]), /CONFIG\.Actor\.documentClass\.fromDropData/);
      assert.equal(BaseActor.fromDropData.name, "bifrostFromDropData");

      assert.deepEqual(await BaseActor.fromDropData({ neptunium: true, key: "monster|mm|goblin" }), {
        provider: "neptunium",
        key: "monster|mm|goblin",
        ctorTag: "BaseActor",
      });
      assert.deepEqual(await SystemItem.fromDropData({ neptunium: true, key: "spell|phb|fireball" }), {
        provider: "neptunium",
        key: "spell|phb|fireball",
        ctorTag: "SystemItem",
      });
      assert.equal((await BaseActor.fromDropData({ uuid: "Actor.native" })).native, true);
      assert.deepEqual(nativeCalls.map(call => call.cls), ["BaseActor"]);
    });
  } finally {
    console.warn = originalWarn;
  }
});
