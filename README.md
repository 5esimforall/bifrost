# Bifrost（彩虹桥）

面向 Foundry V13 按需内容模组（[Cold Fish](../cold-fish/DESIGN.md)、[Neptunium](../neptunium/DESIGN.md)）的纯 ESM 共享机制层与单向同步校验工具。

本仓库不是独立的 Foundry 运行时模组（不包含 `module.json`）；下游模组通过 `tools/sync.mjs` 将 `src/*.mjs` 同步到各自 `module/scripts/shared/` 并由 `pnpm run check` 校验零漂移，使每个发行包继续保持运行期零额外模组依赖。

## 目录结构

| 路径 | 职责 |
| --- | --- |
| `src/lru-cache.mjs` | 有界条数、字节预算与空闲 TTL 淘汰的 LRU 缓存 |
| `src/quick-insert-bridge.mjs` | Quick Insert 虚拟检索条目增量同步与 `CompendiumSearchItem` 基类适配 |
| `src/truesight-pack-bridge.mjs` | Truesight 只读虚拟合集与出版物提供方桥接 |
| `src/drop-interceptor.mjs` | Foundry `Document.fromDropData` 多提供方链式拦截器（启用 libWrapper 时注册包装，否则幂等直接替换） |
| `types/bifrost.d.ts` | 纯结构化类型契约（随同步生成至下游 `types/shared/bifrost.d.ts`） |
| `tools/sync.mjs` | 下游同步与漂移校验工具 |
| `tools/check.mjs` | 语法与同步自检入口 |
| `tests/` | `node --test` 单元测试 |

## 拖放拦截

Cold Fish 与 Neptunium 都要在 Foundry 解析拖放数据时认领自己的虚拟条目，同时把其他拖放原样交给 Foundry、游戏系统与第三方模组。`installDocumentDropInterceptor` 在各文档类的 `fromDropData` 上安装同一套路由：提供方 `match` 接受的载荷交给 `handle`，其余载荷传给链上的下一层。调用方传入唯一的 `symbolKey` 与自身模组 ID `packageId`。

安装方式取决于世界是否启用 libWrapper。直接改写已被 libWrapper 包装的方法会触发 libWrapper 的冲突警告，因此启用时改由 libWrapper 管理包装链：

| 环境 | 安装方式 | 拦截目标 | 幂等与多提供方 |
| --- | --- | --- | --- |
| 启用 `lib-wrapper` | 以 `packageId` 调用 `libWrapper.register(packageId, target, fn, "MIXED")`；`MIXED` 允许认领载荷后不再调用下一层 | `CONFIG.<type>.documentClass.fromDropData`；系统子类替换核心类时另加核心基类 `<type>.fromDropData`（dnd5e 物品目录直接调用基类） | 同一 `symbolKey` 重复安装跳过已注册的类；各 Bifrost 提供方经 `globalThis[Symbol.for("bifrost.dropInterceptor.libWrapperProviders")]` 互相发现，并以 `libWrapper.ignore_conflicts` 声明认领自身载荷时跳过对方属于预期 |
| 未启用 | 直接替换 `fromDropData`，新函数带 `Symbol.for(symbolKey)` 标记并把被替换的函数作为下一层 | `collectDocumentDropTargets` 收集的配置类、`implementation` 与核心基类 | 已带同一标记的函数跳过；不同提供方逐层嵌套 |

libWrapper 在 `Game#initialize` 中、`init` Hook 之前就绪，安装应在此之后进行（两个下游均在 `ready` 安装）。libWrapper 拒绝某个目标时，该目标退回直接替换并在控制台警告，保证拖放可用。

## 常用命令

```bash
pnpm test
pnpm run typecheck
pnpm run check
```
