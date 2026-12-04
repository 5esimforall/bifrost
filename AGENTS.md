# AGENTS

本文件指导自动化助手在 `bifrost`（彩虹桥）项目中工作。开始任务前，先阅读工作区公共规则 [../../AGENTS.md](../../AGENTS.md)，再阅读本文件。

## 职责与边界

- 本项目是工作区内部的纯机制共享源码库（非独立 Foundry 运行时模组，不设 `module.json`），为 `cold-fish` 与 `neptunium` 提供统一的底层纯 ESM 模块与同步校验工具：
  - `src/lru-cache.mjs`：有界字节预算与空闲 TTL 淘汰的 LRU 分片缓存。
  - `src/quick-insert-bridge.mjs`：`QuickInsert.searchLib` 虚拟条目增量同步、`CompendiumSearchItem` 基类探测（并跳过已有虚拟条目以避免多提供方互相继承）与同步重注入。
  - `src/truesight-pack-bridge.mjs`：Truesight 只读虚拟合集与补充出版物同步桥接。
  - `src/drop-interceptor.mjs`：Foundry 文档类 `fromDropData` 幂等拦截与多提供方安全链式透传；启用 libWrapper 时以调用方 `packageId` 注册 `MIXED` 包装，未启用时直接替换。
- `src/` 下的模块必须保持浏览器原生 ESM（`// @ts-check`、零 Node 内置依赖、零第三方依赖、不假设特定消费者业务逻辑）。
- `types/bifrost.d.ts` 保持纯粹的结构化 TypeScript 接口，不引用 `fvtt-types` 或 `@types/node` 全局类型，以便下游在不同 `tsconfig` 层级（含 `"types": []` 的纯领域检查配置）直接校验。

## 同步与验证

- 修改 `src/` 或 `types/bifrost.d.ts` 后，先在本项目运行 `pnpm test` 与 `pnpm run check`。
- 再在下游消费项目（`projects/cold-fish`、`projects/neptunium`）运行各自的 `pnpm run sync:shared`、`pnpm test` 与 `pnpm run check`。
