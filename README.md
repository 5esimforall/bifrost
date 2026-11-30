# fvtt-virtual-bridge

面向 Foundry V13 按需内容模组（[Cold Fish](../cold-fish/DESIGN.md)、[Neptunium](../neptunium/DESIGN.md)）的纯 ESM 共享机制层与单向同步校验工具。

本仓库不是独立的 Foundry 运行时模组（不包含 `module.json`）；下游模组通过 `tools/sync.mjs` 将 `src/*.mjs` 同步到各自 `module/scripts/shared/` 并由 `pnpm run check` 校验零漂移，使每个发行包继续保持运行期零额外模组依赖。

## 目录结构

| 路径 | 职责 |
| --- | --- |
| `src/lru-cache.mjs` | 有界条数、字节预算与空闲 TTL 淘汰的 LRU 缓存 |
| `src/quick-insert-bridge.mjs` | Quick Insert 虚拟检索条目增量同步与 `CompendiumSearchItem` 基类适配 |
| `src/truesight-pack-bridge.mjs` | Truesight 只读虚拟合集与出版物提供方桥接 |
| `src/drop-interceptor.mjs` | Foundry `Document.fromDropData` 幂等链式拦截器 |
| `types/bridge.d.ts` | 纯结构化类型契约（随同步生成至下游 `types/shared/virtual-bridge.d.ts`） |
| `tools/sync.mjs` | 下游同步与漂移校验工具 |
| `tools/check.mjs` | 语法与同步自检入口 |
| `tests/` | `node --test` 单元测试 |

## 常用命令

```bash
pnpm test
pnpm run typecheck
pnpm run check
```
