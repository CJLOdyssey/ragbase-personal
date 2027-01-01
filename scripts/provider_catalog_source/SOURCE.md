# provider_catalog_source（只读源快照）

本目录是生成 `src/lib/model/provider_catalog.json` 的上游数据快照，来自 Cherry Studio 官方仓库
`CherryHQ/cherry-studio` 的 `packages/provider-registry/data/`（即 Cherry 的 provider-registry 目录数据，
其服务商与模型清单派生于 models.dev）。

## 快照信息

| 文件 | 上游文件 | 内容版本 | 条数 | sha256 |
| --- | --- | --- | --- | --- |
| `providers.json` | `packages/provider-registry/data/providers.json` | `7dc81364b9218131` | 71 家服务商 | `745b2fd32b9217afd45c16a869aacd40704edbe82f54be60f387843e8bbb1028` |
| `models.json` | `packages/provider-registry/data/models.json` | `17b85a8b45b583e6` | 1058 个模型 | `0b68154e1d7c30919909f103ee8f216551e99db3a2df328091a08585c4ccfbea` |
| `provider-models.json` | `packages/provider-registry/data/provider-models.json` | `5a932dea2c506708` | 2100 条服务商模型覆盖 | `c2c5741511d28748d1cf0221d4fa282ca608a0a63308eac46b8a0b640996773c` |

- 仓库：`CherryHQ/cherry-studio`
- 提交：`d0eff33fa57f78f7d3151ac3d1ab6dfffcbdcd33`
- 抓取日期：2027-01-01（Asia/Shanghai）
- 为什么不直接接 models.dev 实时 API：实时接口当前返回约 330 家服务商 / 10936 个模型，版本漂移会让验收数字与
  回归断言不稳定；Cherry 的 provider-registry 快照经其自身整理（含覆盖项与版本号），且与竞品「模型服务」使用的
  目录同源，因此锁定该提交作为可复现快照。

## 生成与校验

```bash
# 重新生成 src/lib/model/provider_catalog.json
node scripts/generate_provider_catalog.mjs

# 仅校验：源快照 sha256 是否变化、生成产物是否与当前源一致（CI/单测使用）
node scripts/generate_provider_catalog.mjs --check
```

校验脚本允许以下上游数据现状（均已在 `docs/status/development_task_queue.md` 的 B25B 执行记录登记）：

1. 4 家服务商（`azure-openai`、`vertexai`、`gpustack`、`aws-bedrock`）没有固定 `baseUrl`，仅记录端点类型与适配族；
2. `provider-models.json` 存在 81 组同 `(providerId, modelId)`、不同 `apiModelId` 的变体，唯一键为三元组；
3. 182 条服务商覆盖项引用了不在 `models.json` 里的服务商专属模型 id（覆盖项保留，不强行并入模型主表）。

## 更新流程

1. 从目标 Cherry Studio 提交复制上述三个 JSON 覆盖本目录文件；
2. 更新本文件的提交号、内容版本与 sha256；
3. 运行 `node scripts/generate_provider_catalog.mjs` 重新生成产物，并运行
   `npx vitest run tests/unit/provider_catalog.test.ts --maxWorkers=1`；
4. 如精选预设映射的 `catalogProviderId` 在上游改名，同步调整 `src/lib/model/provider_presets.ts`。
