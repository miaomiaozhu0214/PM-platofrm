# 历史需求文档统一管理：澄清答复与实施路线图

> 本文档落实「需求文档治理澄清」计划的三项交付物：最小五题答复、P0/P1 可执行方案、与迭代导入流水线对齐说明。  
> 修订日期：2026-05-17  
> 前置选择（已确认）：**混合真相源**；**查现状 / 写迭代 / 治理** 三者并重。

---

## 一、最小五题答复

下列第 1～2、5 题含**建议默认**（标 `【建议】`），你可直接推翻；无标注项来自你已确认的方向。

### 1. 功能粒度（A-1）与跨端策略（A-3）

| 项 | 结论 |
|----|------|
| **主粒度** | **以「页面/屏幕」为功能库主节点**（与当前 `Feature` 树、导入脚本 `平台 > 模块 > 子页` 一致），例如 `云租前台 > 需求管理 > 列表、新增`。 |
| **辅粒度** | **【建议】** 在 P2 为「跨页面业务规则」增加 **逻辑能力标签**（如「按当前项目过滤需求」），挂在相关页面下，不单独替代页面树。 |
| **跨端** | **分平台各看各的**（维持现状：`云租前台` / `云租APP` / `云租后台` 三棵子树）；在功能详情增加 **「关联端」** 链接（同业务在不同端的兄弟节点）。 |
| **理由** | 与现有 V1.3 灌库、询比价/组织架构导入路径一致；PM 查现状时习惯按端+页面定位；合并跨端节点会在融合时放大命名冲突。 |

### 2. 可信度分级与核实人（B-5、B-6）

**分级（写入 `FeatureContentBlock.metadata`，见第二节 P1）：**

| 等级 | 代码 | 含义 | 典型来源 |
|------|------|------|----------|
| 已融合文档 | `doc_fused` | AI/规则融合后的默认展示态 | 迭代导入 `--commit`、队列 extract、4b 确认写入 |
| 人工核实 | `human_reviewed` | PM 已通读，认为文档自洽 | 导入预览人工签字、功能点页「标记已核实」 |
| 与生产对齐 | `prod_aligned` | 已与线上或代码走查一致 | 负责人走查、测试结论、关键迭代验收 |
| 存疑 | `disputed` | 已知与生产或其他文档不一致 | 冲突工单未结、研发反馈 |

**核实人【建议】：**

- 升级为 `human_reviewed`：**产品线参与者及以上**（owner / participant）。
- 升级为 `prod_aligned`：**产品线 owner** 或你指定的 **领域负责人**（如「询比价」模块 PM）。
- 发现偏差主入口 **【建议】**：研发/测试在评审会反馈 → PM 在功能点标记；二期再接 JIRA/飞书工单摘要（P1 不做对接）。

**冲突裁决【建议】**：文档间冲突 → 冲突工单 + 融合预览；与生产冲突 → 以 `prod_aligned` 块为准展示，其余块折叠并显示来源。

### 3. 云租冷启动策略（D-15、D-16）

| 项 | 结论 |
|----|------|
| **底稿** | 以 **《云租需求说明书 V1.3》** 全量灌库（脚本 [`scripts/import-yunzu-v13-from-md.ts`](../scripts/import-yunzu-v13-from-md.ts)，`--wipe --import` 仅冷启动一次）。 |
| **增量** | 按 **立项时间顺序** 灌历次迭代 PRD（Word/docx 为主）；优先 **近 2 年** 且影响 **核心交易链** 的文档，更早的零散迭代按需补。 |
| **文档形态** | 当前样本均为 **docx**（`Doc-spec/`、产品方案目录）；预处理链路已支持 docx → Markdown。 |
| **已生成预览、待 commit 的迭代** | 询比价 V1.2（17 项修改融合）、组织架构 V3（10 新增 + 32 修改融合），见 `Doc-spec/out/yunzu-xbj-v12/`、`yunzu-org-v3/`。 |
| **人力【建议】** | 你统筹标准与抽检；各模块 PM **每份文档约 30 分钟** 预览（`preview.md` + 抽检 `fusion/f-*-fused.md`）后 `--commit`。 |

### 4. 「云租功能库 v1 完成」验收标准（F-22）

满足以下 **全部** 即视为云租 v1（P0 完成）：

1. **底稿入库**：V1.3 已导入，三端 + `云租公共`（第 1～3 章）可在「功能点」树浏览。
2. **核心链迭代已融合**：至少完成并 commit：**询比价 V1.2**、**组织架构 V3**，以及 **【建议】** 再补 1 份「项目维度/权限」类迭代（若存在独立 PRD）。
3. **覆盖率**：核心业务流程（登录 → 操作台 → 需求 → 询价 → 比价 → 中标 → 合同/结算）相关页面，**≥90%** 节点具备非空「规则说明」或「字段清单」块（概述+原型可二选一补齐）。
4. **可查**：任选下面「查询样例」中 3 项，PM 在 **5 分钟内** 通过功能树定位到正确节点并读到完整规则（不要求 QA 对话）。
5. **可追溯**：上述融合过的功能块带 `sourceDocId` 或 metadata 中的 `sourceIteration`（P1 字段，P0 以现有 `sourceDocId` 为先）。
6. **无阻塞性待选型**：`import-plan.json` 中 `待人工选型` 为 0（当前两份预览均已满足）。

### 5. 真实查询样例与期望耗时（C-9）

以下为 **【建议】** 验收用例（源自云租业务与已导入预览摘要）；你可替换为上周真实查询：

| # | 查询问题 | 期望路径 | 期望耗时 |
|---|----------|----------|----------|
| Q1 | 比价时中标标记与设备需求数量有何约束？ | `云租前台 > 比价管理` → 规则说明 / 字段清单 | ≤ 3 分钟 |
| Q2 | 创建需求时项目如何关联、列表如何过滤？ | `云租前台 > 需求管理` → 列表/详情 | ≤ 3 分钟 |
| Q3 | 项目成员谁能邀请、权限边界？ | `云租前台 > 项目成员管理`（组织架构 V3 新增） | ≤ 5 分钟 |
| Q4 | APP 操作台询比价入口展示规则？ | `云租APP > 操作台` | ≤ 5 分钟 |
| Q5 | 租赁设备负责人角色可见哪些菜单？ | `云租前台 > 操作台` + 权限相关块 | ≤ 5 分钟 |

**交付形态优先级【建议】**：**P0** 功能树浏览 + 块内全文；**P0+** 功能库关键字搜索；**P1** 问答（`qa`）仅作辅助，不作为 v1 验收必选项。

---

## 二、P0：云租样板（可执行）

### 2.1 目标

在单产品线「云租」上跑通：**底稿 + 有序迭代融合 → 可浏览的当前功能库**，支撑查现状与治理盘点。

### 2.2 任务清单与验收

| 序号 | 任务 | 负责 | 验收 |
|------|------|------|------|
| P0-1 | V1.3 冷启动灌库（`import-yunzu-v13-from-md.ts --wipe --import`） | 你/脚本 | 功能点树三端+公共章节齐全 |
| P0-2 | 询比价 V1.2：`--dry-run` 审 preview → `--commit --plan .../yunzu-xbj-v12/import-plan.json` | PM 抽检 + 你执行 | Q1/Q2/Q5 可查 |
| P0-3 | 组织架构 V3：同上 `yunzu-org-v3` | 同上 | Q3 可查 |
| P0-4 | 【可选】补灌 1～2 份近 2 年关键迭代 docx | 按目录排期 | 覆盖率表 ≥90% |
| P0-5 | 填写《云租 v1 覆盖率》表（见下） | PM | 第一节第 4 条全满足 |

**覆盖率表（模板）：**

| 流程阶段 | 关键页面 | 规则块 | 字段块 | 备注 |
|----------|----------|--------|--------|------|
| 登录/企业 | 登录页、选择企业 | ☐ | ☐ | |
| 操作台 | 操作台 | ☐ | ☐ | |
| 询比价 | 需求/询价/比价/中标 | ☐ | ☐ | |
| 组织/项目 | 项目信息、项目成员 | ☐ | ☐ | |
| … | … | … | … | |

### 2.3 与平台能力映射

- **不做新功能开发**即可完成 P0（脚本 + 现有功能点页）。
- 迭代上传 UI、队列 extract 用于 **P2 之后** 的新立项；P0 以 **批量导入脚本** 为主。

### 2.4 风险与缓解

| 风险 | 缓解 |
|------|------|
| AI 融合漏保留旧规则 | 抽检 `*-fused.md` 与 `*-existing.md` diff；存疑标 `disputed`（P1） |
| 文档标题与库路径不一致 | 使用 `resolve-mapping.json`（脚本已支持） |
| 图片路径失效 | 以规则/字段为准；原型图作参考 |

---

## 三、P1：混合真相源 v1（数据模型 + UI）

### 3.1 目标

在功能块上表达 **来源与可信度**，默认展示融合文档，允许人工升级为核实/与生产对齐，并保留变更时间线入口。

### 3.2 数据模型（建议迁移）

**方案 A（推荐）：扩展 `FeatureContentBlock.metadata` JSON，不新增表。**

```typescript
// metadata 约定（TypeScript 类型建议放入 src/types/contentBlockMetadata.ts）
type ContentTrustLevel =
  | 'doc_fused'
  | 'human_reviewed'
  | 'prod_aligned'
  | 'disputed'

interface FeatureContentBlockMetadata {
  deleted?: boolean
  trustLevel?: ContentTrustLevel      // 默认 doc_fused
  trustUpdatedAt?: string             // ISO8601
  trustUpdatedBy?: string             // userId
  sourceIteration?: string            // 立项名，如「云租组织架构优化」
  sourceDocId?: string                // 与列 source_doc_id 冗余可二选一
  prodAlignNote?: string              // 与生产对齐时的说明
  fieldRows?: unknown                 // 现有字段表结构
}
```

**方案 B（可选 P1.5）：`FeatureContentBlockTrust` 审计表**  
记录每次等级变更（who/when/from/to），用于治理报表；v1 可仅用 metadata + `FeatureHistory`。

**Prisma 变更（最小）：**

- 无需改表结构即可落 P1（JSON metadata）。
- 【可选】新增枚举类型文档化于 `Feature_spec.md`，与 API 字典同步。

### 3.3 API（建议）

| 方法 | 路径 | 说明 |
|------|------|------|
| PATCH | `/api/features/:featureId/blocks/:blockId/trust` | body: `{ trustLevel, prodAlignNote? }` |
| GET | `/api/product-lines/:id/features/:featureId` | 响应中 blocks 带 `metadata.trustLevel` |
| GET | `/api/product-lines/:id/governance/summary` | 各 trustLevel 计数、disputed 列表 |

权限：`trustLevel` 升至 `prod_aligned` 需 **owner**；其余 **participant+**。

### 3.4 UI（功能点页）

1. **块标题旁徽章**：已融合 / 已核实 / 已对齐 / 存疑（颜色区分）。
2. **块操作菜单**：「标记已核实」「标记与生产对齐」「标为存疑」+ 备注。
3. **功能详情侧栏**：`FeatureHistory` 时间线（已有模型）+ 来源文档链接。
4. **产品线治理 Tab【建议 P1.5】**：disputed 数量、无规则块的功能列表（导出 CSV）。

### 3.5 P1 验收标准

- 任意内容块可设置/展示四种 `trustLevel` 之一。
- 功能点详情默认展开 `doc_fused` 与 `prod_aligned`；`disputed` 置顶提示。
- 至少 10 个云租核心块完成人工标注试点（你或 owner 操作）。
- API 与权限按上表实现并通过 `测试用例.md` 增补用例。

### 3.6 实施顺序（开发）

1. 类型 + PATCH 接口 + 权限（1～2 天）
2. 功能点页徽章与菜单（1～2 天）
3. 导入脚本 commit 时写入默认 `doc_fused` + `sourceIteration`（0.5 天）
4. 治理 summary 接口（1 天，可挪 P1.5）

---

## 四、与「询比价/组织架构导入」对齐及产品化

### 4.1 当前进度（截至 2026-05-17）

| 文档 | 输出目录 | 统计 | 数据库 |
|------|----------|------|--------|
| 询比价 V1.2 | `Doc-spec/out/yunzu-xbj-v12/` | 17 modified，0 pending | **未 commit**（仅有 `import-plan.json` + fusion 产物） |
| 组织架构 V3 | `Doc-spec/out/yunzu-org-v3/` | 10 added + 32 modified，0 pending | **未 commit** |
| V1.3 底稿 | `import-yunzu-v13-from-md.ts` | 全量脚本 | 需确认是否已执行 `--import` |

流水线能力（[`import-yunzu-iterative-spec.ts`](../scripts/import-yunzu-iterative-spec.ts)）已具备：预处理 → 解析 → 命中/别名 → AI 融合 → `preview.md` → `--commit`。

### 4.2 与平台「迭代管理」的关系

```mermaid
flowchart TB
  subgraph now [当前_P0]
    S1[import-yunzu-iterative-spec.ts]
    S2[Chat或CLI执行]
    S3[功能库Postgres]
    S1 --> S2 --> S3
  end
  subgraph future [目标_P2产品化]
    U1[迭代管理页上传]
    U2[复用预处理与融合服务]
    U3[预览UI确认]
    U4[commit写入]
    U1 --> U2 --> U3 --> U4 --> S3
  end
  now --> future
```

| 能力 | 脚本（现在） | 平台上传（未来） |
|------|--------------|------------------|
| docx 预处理 | ✅ 复用 `documentPreprocess.service` | ✅ 已有 |
| 功能命中/融合 | ✅ 脚本内 | 需抽 `iterativeImport.service.ts` |
| 预览确认 | `preview.md` 人工读 | 迭代页「导入预览」组件 |
| 冲突 | resolve-mapping.json | 待选型 UI |
| 写库 | `--commit` | 同 API |

**结论【建议】**：

- **P0**：继续用脚本 commit 两份预览，不阻塞产品化。
- **P2**：将脚本主流程抽为服务，在 **迭代管理** 增加「历史/增量导入」向导（上传 → 预览树 → 融合 diff → 确认写入）；与队列 extract **并行**，不替代（新立项仍走 4a/4b）。
- **不**在 P0/P1 做「迭代导入」按钮，避免与混合真相源开发抢资源。

### 4.3 产品化里程碑（衔接 P2）

| 里程碑 | 内容 |
|--------|------|
| M1 | `IterativeImportService` 从脚本抽取 dry-run / commit |
| M2 | `POST /api/documents/iterative-import/preview` + 前端预览页 |
| M3 | 与 `resolve-mapping` 等价的待选型 UI |
| M4 | 权限：仅 participant+ 可 commit |

---

## 五、后续阶段摘要（P2～P4）

| 阶段 | 要点 |
|------|------|
| **P2 写迭代闭环** | 功能库导出章节 → Word 写作 → 导入融合；强约束「变更说明 + 影响功能列表」 |
| **P3 多产品线** | 统一命名规范（页面标准名称树）；各线 owner 维护 |
| **P4 代码对照** | 高价值功能 semi-auto 对照 `zqyl-yunzu`；非 v1 必需 |

---

## 六、待你确认或推翻的 3 项【建议默认】

1. 跨端是否坚持 **分平台**，仅加「关联端」链接？  
2. `prod_aligned` 是否仅 **owner** 可标？  
3. P0 是否在 commit 询比价/组织架构后，**必须**再灌第 3 份迭代才称 v1 完成？

确认后即可按第二节任务表执行 P0；P1 开发可按第三节 3.6 排期。
