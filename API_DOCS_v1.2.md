# 产品线管理平台 — 后端架构与完整 API 文档

> **版本**: v1.3 | **技术栈**: Node.js + TypeScript + Express + Prisma + PostgreSQL + Redis + BullMQ + Socket.IO + Neo4j + Kimi/Moonshot 兼容 API + Cursor SDK（可选）

---

## 版本说明

本文件基于 `API_DOCS.md` v1.1 的结构补充近期改动，原文档不覆盖。

### v1.3 更新（对齐当前仓库路由与近期迭代）

- **路由挂载**：`/api/cursor-sdk-test`（Cursor SDK 调试，仅 admin）、`/api/feature-library-ai`（功能库上下文检索与 Cursor 问答）。
- **迭代文档**：上传后预处理为 Markdown（必要时异步）；显式 `POST .../start-ai-processing` 进入 BullMQ 流水线；支持 `POST .../repreprocess` 重新预处理；**历史文档处理工作台**提供 6 条 `POST .../workbench/*` 接口（Cursor / Kimi 双路径：解析、比对、抽取）。
- **全量功能库**：补充 `PUT /features/:id/move`（拖拽调整父子关系与同序排序）。
- **架构与目录**：文档中的 Routes 列表、`src/routes` 列举与 `src/index.ts` 保持一致。

### v1.2 主要更新（归档）

- 产品线新增 `type` 与 `platform` 字段，并补充 `public_service`、`design_spec` 类型。
- 新增平台参数配置接口：管理员可维护 Kimi API Key、Base URL、模型、超时、温度。
- 新增 LLM 提示词日志接口：可查看所有大模型调用时系统生成/拼接的原始提示词。
- 新增会话与上下文底座：`ChatSession`、`ChatMessage`，支持聊天上下文持久化与压缩。
- 新增知识库相关数据结构：知识分片、当前知识快照、知识事实、图片关联。
- 补充 QA 接口：基于产品线知识库问答，并与会话能力打通。
- Step4 功能提取改为“两阶段 Agent 化流程”：候选事实抽取 -> 全局归并 -> 本地兜底转换。
- 冲突条目新增 `ignored` 字段，支持冲突忽略/保留双方文本后继续生成版本。
- 补充变更提案数据模型，为后续聊天产出代码变更做持久化准备。

---

## 目录

- [全局约定（集成必读）](#0-全局约定集成必读)
1. [整体架构](#1-整体架构)
2. [目录结构](#2-目录结构)
3. [数据模型](#3-数据模型)
4. [LLM 分步调用流程](#4-llm-分步调用流程)
5. [异步任务队列](#5-异步任务队列)
6. [API 接口文档](#6-api-接口文档)
   - [认证模块](#61-认证模块)
   - [用户管理模块](#62-用户管理模块)
   - [仪表盘模块](#63-仪表盘模块)
   - [产品线模块](#64-产品线模块)
   - [迭代文档模块](#65-迭代文档模块)
   - [AI 任务模块](#66-ai-任务模块)
   - [全量功能库模块](#67-全量功能库模块)
   - [冲突检测模块](#68-冲突检测模块)
   - [知识问答模块](#69-知识问答模块)
   - [会话上下文模块](#610-会话上下文模块)
   - [平台参数配置模块](#611-平台参数配置模块)
   - [LLM 提示词日志模块](#612-llm-提示词日志模块)
   - [Cursor SDK 调试模块](#613-cursor-sdk-调试模块)
   - [功能库 AI 模块](#614-功能库-ai-模块)
7. [WebSocket 事件](#7-websocket-事件)
8. [错误码说明](#8-错误码说明)
9. [环境配置与启动](#9-环境配置与启动)

---

## 0. 全局约定（集成必读）

本节对应前文评估中的「一、强烈建议」与「二、建议补充」：**对接第三方系统、编写自动化测试前请先读完**。若与具体路由章节冲突，以 **`src/` 实际代码** 为准；枚举值以 **`prisma/schema.prisma`** 为准。

### 0.1 Base URL、前缀与健康检查

- **业务 API 前缀**：除特别声明外，REST 接口均在 **`/api/*`** 下（例如 `/api/auth/login`）。
- **探活（无 `/api` 前缀）**：`GET /health` → `{ "status": "ok", "timestamp": "<ISO8601>" }`，可用于负载均衡与健康检查；**不计入**全局限流统计（见 `src/index.ts` 中 `skip: req.path === '/health'`）。
- **静态资源**：上传产物等可通过 **`/uploads/*`** 映射到本地 `public/uploads`（与文档下载、图片引用有关）。

### 0.2 鉴权（JWT）

- **请求头**：`Authorization: Bearer <token>`。
- **登录**：`POST /api/auth/login`，响应 `data.token`；默认过期时间由环境变量 **`JWT_EXPIRES_IN`** 控制（默认 `7d`），密钥 **`JWT_SECRET`**。
- **载荷**：JWT 内含 `userId`、`role`（`admin` | `pm`）、`productLineIds`。服务端在 `authenticate` 中间件中会**刷新**非 admin 用户的 `productLineIds`（与 `user_product_lines` 表同步），避免长期会话看不到新分配的产品线。
- **管理员**：`role === admin` 可访问用户管理、平台参数、LLM 调试日志、**Cursor SDK 调试**等接口；多数产品线相关校验对 admin **直通**。

### 0.3 统一响应形态

**成功（常见）**

```json
{ "success": true, "data": { } }
```

部分接口会额外返回 `message` 字段。

**失败（业务错误，经由 `AppError`）**

```json
{ "success": false, "error": "人类可读说明", "code": "VALIDATION_ERROR" }
```

- `code` 可选；存在时便于客户端分支处理（见 §8）。
- **数据库唯一约束冲突**（Prisma `P2002`）：HTTP **409**，`code` 为 **`DB_UNIQUE_CONFLICT`**。
- **路由未命中**：HTTP **404**，形如 `{ "success": false, "error": "接口不存在" }`（**无** `code` 字段）。

### 0.4 分页与列表（约定）

各列表接口参数略有差异，常见约定：

- Query：`page`（默认多为 `1`）、`pageSize`（默认多为 `10`～`20`，部分接口有上限如 **50**）。
- 响应：`data.items` + `data.total`（或等价字段），具体以该路由响应示例为准。
- 调用方应遵循各接口标明的 **最大 `pageSize`**，避免单次拉取过大。

### 0.5 请求体大小与文件上传

- **JSON body**：`express.json` 限制 **10mb**（见 `src/index.ts`）。
- **文档上传**：`POST /api/documents`，`multipart/form-data`，字段名 **`file`**；允许类型以路由与预处理逻辑为准（常见：`docx` / `pdf` / `md` / `html` / `htm`）。上传成功后文件 URL 存入文档记录，预处理异步生成 **`preprocessedMarkdown`**。
- **工作台**：向 `POST /api/documents/:id/workbench/*` 发送的 `inputs[].content` 会参与拼装模型输入，体量受服务端常量约束（例如解析路径上的 `WORKBENCH_PARSE_MAX_CHARS` 等，详见 `src/routes/documents.ts`）。

### 0.6 权限与产品线成员角色（摘要）

| 维度 | 说明 |
|------|------|
| **全局角色** `UserRole` | `admin`：管理用户、平台参数、调试接口等；`pm`：业务操作账号。 |
| **产品线访问** | 非 admin：仅能访问 JWT 刷新后的 **`productLineIds`** 内产品线数据（文档、功能树、冲突等路由普遍校验）。 |
| **成员角色** `ProductLineMemberRole`（表 `user_product_lines.role`） | `owner` / `participant` / `viewer`：**模型已建模**，用于描述负责人/参与者/只读；当前 REST 层多数只做「是否在该产品线」校验，**细粒度写权限以路由实现为准**。 |

### 0.7 限流策略（摘要）

当 **`DISABLE_RATE_LIMIT !== 'true'`** 时（见 §9 环境变量）：

| 策略 | 窗口 | 默认上限 | 适用范围（摘要） |
|------|------|-----------|------------------|
| 全局 | 15 分钟 | `RATE_LIMIT_GLOBAL_MAX`（默认 3000） | 几乎全部请求；**跳过** `GET /health` |
| 登录 | 5 分钟 | `RATE_LIMIT_LOGIN_MAX`（默认 20） | **`POST /api/auth/login`** |
| AI 触发 | 1 分钟 | `RATE_LIMIT_AI_MAX`（默认 30） | **`/api/ai-tasks`**、`PUT /api/documents/:id/retry`、`POST /api/documents/:id/steps/:step/retry` |

> **说明**：`/api/documents/:id/workbench/*`、Cursor / Kimi 单次调用等路径**不在**上述第三条 Express `rateLimit` 挂载列表中，但仍受**全局限流**约束。

### 0.8 核心业务枚举（摘自 Prisma，迭代中以仓库为准）

**文档状态 `DocumentStatus`**

| 值 | 含义（摘要） |
|----|----------------|
| `waiting` | 等待执行（队列等待） |
| `pending_execution` | 兼容旧状态，语义同等待 |
| `preprocessing` | 预处理为 Markdown 等 |
| `waiting_ai` | 预处理完成，待用户手动触发 AI |
| `processing` | 流水线执行中 |
| `conflict` | 检测到冲突，待人审 |
| `success` | 主线与图谱均完成 |
| `failed` | 非图谱阶段失败 |
| `graph_processing` | 图谱提取中 |
| `graph_failed` | 图谱提取失败 |

**预处理字段 `Document.preprocessStatus`（字符串）**：代码中使用 **`processing`** | **`completed`** | **`failed`** 等（非 Prisma enum，以接口返回与写入逻辑为准）。

**AI 任务 `AiTaskType` / `AiTaskStatus`**

- **类型**：`parse` | `compare` | `rewrite` | `merge` | `extract` | `graph`
- **状态**：`pending` | `running` | `success` | `failed` | `retrying`

**冲突工单 `ConflictOrderStatus`**：`pending` | `resolved`

### 0.9 迭代文档工作台响应约定（摘要）

以下六条接口在成功时均为 **`{ success: true, data: { ... } }`**，典型字段包括（以 **`parse-with-cursor`** 为例，其余路径形状类似）：

- **`status`**：底层 Cursor/Kimi 运行状态。
- **`result`** / **`parsed`**：结构化解析或比对、抽取结果（部分为 JSON 字符串嵌套）。
- **`task`**：写入的 `AiTask` 摘要（`id`、`type`、`status`、`result` 等），便于前端追加到当前文档任务列表。
- 另可能包含 **`rawResult`**、**`rawPrompt`**、**`runId`**、**`durationMs`** 等调试字段。

具体字段集合以 **`src/routes/documents.ts`** 各 `res.json` 为准。

### 0.10 Cursor SDK 与功能库 AI（依赖摘要）

| 能力 | 路由前缀 | 依赖摘要 |
|------|-----------|-----------|
| Cursor SDK 调试 | `/api/cursor-sdk-test` | 需 **`CURSOR_API_KEY`**；可选 **`CURSOR_SDK_MODEL`**、**`CURSOR_SDK_TEST_MAX_INPUT_CHARS`**；依赖 **`@cursor/sdk`** 安装与运行环境；失败时可能返回 HTTP 5xx 及业务 `code`（如 `CURSOR_SDK_LOAD_FAILED`、`CURSOR_SDK_CALL_FAILED`）。 |
| 功能库 AI | `/api/feature-library-ai` | 普通登录即可；**`ask-with-cursor`** 依赖 Cursor SDK 可用；**`search`** 仅检索数据库中的功能树与内容块。 |
| Kimi / 模型 | 流水线与工作台 Kimi 路径 | **`KIMI_*`** 等优先通过 **平台参数配置** 写入进程环境（见 §6.11 / §9）。 |

---

## 1. 整体架构

```text
┌─────────────────────────────────────────────────────────────────┐
│                    前端 React + TypeScript                        │
│ 仪表盘 │ 产品线 │ 功能库 │ 迭代管理 │ 冲突检测 │ 平台参数 │ LLM调试 │ QA │ Cursor调试 │
└──────────────────────────┬──────────────────────────────────────┘
                           │ HTTP REST + WebSocket
┌──────────────────────────▼──────────────────────────────────────┐
│                   Express 后端服务                                │
│ Auth MW │ Rate Limit │ Helmet │ CORS │ Static uploads             │
│                                                                  │
│ Routes:                                                          │
│ /auth /users /dashboard /product-lines /documents /features       │
│ /conflicts /ai-tasks /qa /chat-sessions                           │
│ /platform-settings /llm-prompt-debug-logs                       │
│ /cursor-sdk-test /feature-library-ai                              │
│                                                                  │
│ Services:                                                         │
│ Kimi/Moonshot LLM │ Session Engine │ Knowledge Service             │
│ Platform Settings │ Prompt Debug Log │ Cursor SDK Test │ Feature Lib AI │
│                                                                  │
│ Jobs: BullMQ Worker 按产品线串行处理文档 AI 流水线                  │
└──────────┬───────────────────┬───────────────────┬───────────────┘
           │                   │                   │
    ┌──────▼──────┐     ┌──────▼──────┐     ┌──────▼──────┐
    │ PostgreSQL  │     │ Redis       │     │ Neo4j       │
    │ 主数据/日志  │     │ 队列/锁      │     │ 知识图谱     │
    └─────────────┘     └─────────────┘     └─────────────┘
           │
           ▼
  Kimi/Moonshot 兼容大模型 API
  Files API + Chat Completions
```

---

## 2. 目录结构

```text
backend/
├── prisma/
│   ├── schema.prisma
│   └── migrations/
│
├── src/
│   ├── index.ts                         # Express + Socket.IO + Worker 启动
│   ├── middleware/
│   │   └── auth.ts                      # JWT、角色、产品线权限
│   ├── routes/
│   │   ├── auth.ts
│   │   ├── users.ts
│   │   ├── dashboard.ts
│   │   ├── productLines.ts
│   │   ├── documents.ts
│   │   ├── features.ts
│   │   ├── conflicts.ts
│   │   ├── aiTasks.ts
│   │   ├── qa.ts
│   │   ├── chatSessions.ts
│   │   ├── platformSettings.ts
│   │   ├── llmPromptDebugLogs.ts
│   │   ├── cursorSdkTest.ts             # Cursor SDK 调试/单次调用/会话
│   │   └── featureLibraryAi.ts          # 功能库上下文检索与问答编排
│   ├── services/
│   │   ├── kimi.service.ts              # LLM 分步调用、Step4 两阶段抽取、图谱抽取
│   │   ├── knowledge.service.ts         # 知识分片/事实/快照
│   │   ├── sessionEngine.service.ts     # 会话与压缩
│   │   ├── llmSessionAdapter.service.ts # LLM 调用审计与上下文注入适配
│   │   ├── platformSettings.service.ts  # 平台参数与密钥加密
│   │   ├── llmPromptDebugLog.service.ts # 提示词日志写入开关
│   │   ├── cursorSdkTest.service.ts     # Cursor SDK 封装
│   │   └── featureLibraryAi.service.ts  # 功能库结构化检索与上下文拼装
│   ├── jobs/
│   │   └── documentProcessor.ts         # BullMQ 文档处理主流程
│   ├── utils/
│   │   ├── documentParser.ts
│   │   ├── neo4j.ts
│   │   ├── prisma.ts
│   │   ├── logger.ts
│   │   └── errors.ts
│   └── types/
│       └── index.ts
│
├── public/uploads/                      # 原始上传文件与文档图片
├── docker-compose.dev.yml
├── package.json
└── .env.example
```

---

## 3. 数据模型

### ER 图（简化）

```text
User ───── UserProductLine ───── ProductLine
 │                               │
 │                               ├── Document ─── AiTask
 │                               │       │
 │                               │       └── ConflictOrder ─── ConflictItem
 │                               │
 │                               ├── Feature ─── FeatureHistory
 │                               │
 │                               ├── KnowledgeChunk ─── KnowledgeChunkImage
 │                               │        ├── CurrentKnowledgeState
 │                               │        └── KnowledgeFact
 │                               │
 │                               └── ChangeProposal ─── ChangeProposalFile
 │
 └── ChatSession ─── ChatMessage

PlatformSetting
LlmPromptDebugLog
```

### 核心枚举

#### `ProductLineType`

| 值 | 中文含义 |
|---|---|
| `face_to_customer` | 面客产品 |
| `internal` | 内部产品 |
| `public_service` | 公共服务 |
| `design_spec` | 设计规范 |

#### `ProductLinePlatform`

| 值 | 中文含义 |
|---|---|
| `yunlian_front` | 云链前台 |
| `yunzu_front` | 云租前台 |
| `yunzu_app` | 云租APP |
| `middle_platform` | 中台 |
| `yunlian_back` | 云链后台 |
| `yunzu_back` | 云租后台 |
| `lianxin` | 链信 |
| `lianxin_app` | 链信APP |

#### `DocumentStatus`

| 值 | 含义 |
|---|---|
| `waiting` | 等待执行 |
| `pending_execution` | 历史兼容，语义同等待执行 |
| `processing` | 解析/比对/提取处理中 |
| `conflict` | 已检测到冲突，等待人工处理 |
| `graph_processing` | 图谱提取中 |
| `success` | 处理完成 |
| `failed` | 非图谱阶段失败 |
| `graph_failed` | 图谱阶段失败 |

#### `ConflictItem.ignored`

冲突条目新增 `ignored` 字段。当前实现中，用户选择忽略时会把基线文本和新提交文本一起写入 `resolutionText`，用于后续合并流程继续处理，避免流程卡死在冲突节点。

### 新增/增强模型说明

#### 知识库模型

- `KnowledgeChunk`: 文档处理后沉淀的知识分片。
- `KnowledgeChunkImage`: 知识分片关联图片。
- `CurrentKnowledgeState`: 当前有效知识快照，按 `productLineId + logicalChunkKey` 唯一。
- `KnowledgeFact`: 结构化事实，供 QA 和后续比对检索使用。

#### 平台参数模型

- `PlatformSetting`: 管理员维护的 LLM 配置。
- `KIMI_API_KEY` 为敏感参数，使用 `PLATFORM_SETTINGS_SECRET` 派生 AES-256-GCM key 加密存储。

#### LLM 调试日志模型

- `LlmPromptDebugLog`: 记录系统拼接后的 `systemPrompt`、`userContent`、模型、温度、触发功能、用户、文档、产品线等信息。
- 仅当 `LLM_PROMPT_DEBUG_LOG=1` 或 `true` 时写入完整提示词。

#### 会话与上下文模型

- `ChatSession`: 会话主体，支持 `summary`、`messageCount`、`charCount`、`compactedUntil`。
- `ChatMessage`: 会话消息，角色包括 `user`、`assistant`、`tool`、`system`。
- `llmSessionAdapter` 支持 `job`/`chat` 两种 profile，并按 `preview`/`full` 策略写入审计信息。

#### 变更提案模型

- `ChangeProposal`、`ChangeProposalFile`: 为聊天或 Agent 生成代码变更提案预留，不直接落 Git。

---

## 4. LLM 分步调用流程

### 4.1 文档处理主流程

```text
上传文档
  -> Step1 文档解析
  -> Step2 版本比对与冲突检测
      -> 有冲突：创建 ConflictOrder，等待人工处理
      -> 无冲突：构建 Step4 输入
  -> Step4 功能库变更提取
  -> Feature/FeatureHistory/KnowledgeChunk/KnowledgeFact 入库
  -> Step5 图谱三元组提取
  -> Neo4j 写入
  -> success
```

### 4.2 Step4 v1.2 两阶段流程

旧版 Step4 在长文档上直接要求模型输出最终 `changes`，容易出现 JSON 截断、分块层级漂移、重复节点等问题。v1.2 调整为：

```text
Step4a-候选提取
  每个分块只抽“候选功能事实”
  输出较短 candidates JSON

Step4b-全局归并
  基于候选事实进行同义归并、路径规范化、变更类型确认
  输出最终 changes JSON

本地兜底转换
  若 Step4b 失败，候选事实可转换为保守 changes，避免整条链路丢失结果
```

### 4.3 平台模型配置

LLM 运行配置从平台参数缓存读取：

- `KIMI_API_KEY`
- `KIMI_BASE_URL`
- `KIMI_MODEL`
- `KIMI_TIMEOUT_MS`
- `KIMI_TEMPERATURE`

注意：`kimi-k2.*` 系列模型当前强制使用 `temperature=1`，避免模型接口返回 `invalid temperature`。

---

## 5. 异步任务队列

**技术**: BullMQ + Redis

| 配置项 | 当前策略 |
|---|---|
| 队列名 | `doc-pl-{productLineId}` |
| 同产品线并发 | `concurrency=1`，串行处理 |
| Job ID | `doc-{docId}`，防止同一文档重复入队 |
| Worker 锁 | 长时间锁，避免 LLM 请求期间被误判 stalled |
| 重试 | BullMQ 不负责重试；应用层 `runWithRetry` 按步骤重试 |
| 产品线互斥 | `activeDocumentJobs` + `ProductLine.isProcessing` |

---

## 6. API 接口文档

### 公共约定

**Base URL**: `http://localhost:3000/api`

除登录外均需携带：

```http
Authorization: Bearer <token>
```

通用成功响应：

```json
{
  "success": true,
  "data": {}
}
```

通用失败响应：

```json
{
  "success": false,
  "error": "错误信息",
  "code": "ERROR_CODE"
}
```

---

### 6.1 认证模块

#### POST `/auth/login` — 用户登录

```json
{
  "username": "admin",
  "password": "password"
}
```

响应：

```json
{
  "success": true,
  "data": {
    "token": "jwt",
    "user": {
      "id": "uuid",
      "username": "admin",
      "role": "admin",
      "productLineIds": []
    }
  }
}
```

#### PUT `/auth/password` — 修改当前用户密码

```json
{
  "oldPassword": "old",
  "newPassword": "new-password"
}
```

---

### 6.2 用户管理模块

> `/users` 模块仅 `admin` 可访问。`/auth/users` 为早期用户管理接口，建议新功能优先使用 `/users`。

#### GET `/users`

Query：

- `page`: 默认 `1`
- `pageSize`: 默认 `20`
- `keyword`: 用户名搜索

#### POST `/users`

```json
{
  "username": "pm_001",
  "password": "InitialPassword123",
  "role": "pm",
  "productLineIds": ["uuid"]
}
```

#### PUT `/users/:id`

```json
{
  "username": "pm_001",
  "role": "pm",
  "password": "optional-new-password",
  "productLineIds": ["uuid"]
}
```

#### PUT `/users/:id/status`

```json
{
  "status": "active"
}
```

---

### 6.3 仪表盘模块

#### GET `/dashboard/stats`

返回产品线数量、文档数量、功能节点数量、待处理冲突数量。

#### GET `/dashboard/recent-documents`

返回最近上传文档。

#### GET `/dashboard/pending-conflicts`

返回待处理冲突工单摘要。

---

### 6.4 产品线模块

#### GET `/product-lines`

Query：

- `q`: 按产品线名称或负责人搜索

响应项新增：

```json
{
  "id": "uuid",
  "name": "链数一期",
  "owners": ["张三"],
  "type": "face_to_customer",
  "platform": "yunlian_front",
  "description": "说明",
  "currentMergedContent": "<h1>...</h1>",
  "isProcessing": false,
  "version": 3,
  "documentCount": 12,
  "featureCount": 88,
  "createdAt": "2026-04-28T00:00:00.000Z",
  "updatedAt": "2026-04-28T00:00:00.000Z"
}
```

#### GET `/product-lines/:id`

返回单个产品线详情。

#### POST `/product-lines`

```json
{
  "name": "新产品线",
  "owners": ["张三"],
  "type": "public_service",
  "platform": "middle_platform",
  "description": "产品线说明"
}
```

说明：

- 创建后会把所有 `active` 用户写入 `user_product_lines`，满足当前“全部用户可访问”的真实使用规则。

#### PUT `/product-lines/:id`

字段同新建，均可部分更新。

#### PUT `/product-lines/:id/merged-content`

```json
{
  "content": "<h1>当前基线 HTML</h1>"
}
```

说明：

- 只更新 `currentMergedContent`，不触发 AI 重新分析。

#### POST `/product-lines/:id/generate-baseline`

基于当前知识快照自动生成产品线基线。

前置条件：

- 当前产品线至少存在 2 条有效知识分片。

#### GET `/product-lines/:id/download`

下载当前基线文档，输出 `.docx`。

#### DELETE `/product-lines/:id`

软删除产品线。

---

### 6.5 迭代文档模块

#### GET `/documents`

Query：

- `productLineId`（必填）
- `page`、`pageSize`

返回文档列表（含预处理状态、AI 任务摘要等，字段以实际接口为准）。

#### GET `/documents/:id`

返回文档详情、预处理 Markdown、解析内容、AI 任务记录等。

#### POST `/documents`

`multipart/form-data`：

- `file`: `.docx` / `.pdf` / `.md` / `.html` / `.htm`
- `productLineId`
- `projectName`
- `jiraNumbers`: JSON 数组字符串或逗号分隔字符串
- `summary`: 可选

流程（摘要）：

1. 校验产品线权限；文件落盘并上传对象存储，记录 `fileUrl`。
2. 若为 Markdown，可直接写入 `preprocessedMarkdown` 并进入 `waiting_ai`；否则异步预处理为 Markdown（提取文本/图片等到 `public/uploads` 可访问路径）。
3. 创建文档记录；**不会**自动进入 BullMQ 流水线，需用户显式触发下一步。

#### POST `/documents/:id/start-ai-processing`

前置条件：预处理完成且 `preprocessedMarkdown` 非空。将文档置为待队列处理并 `enqueueDocumentJob` 进入标准 AI 流水线（解析→比对→合并→抽取→图谱等，以 `documentProcessor` 为准）。

#### POST `/documents/:id/repreprocess`

将文档重新置为预处理中并后台执行预处理（用于修复预处理失败或更新 Markdown）。

#### 历史文档处理工作台（可选步骤，不入主队列）

以下接口均在文档预处理完成后可用；请求体结构相同，均为：

```json
{
  "inputs": [
    {
      "id": "artifact-id",
      "label": "展示名称",
      "source": "来源说明，可选",
      "content": "参与模型的完整文本"
    }
  ]
}
```

- `POST /documents/:id/workbench/parse-with-cursor` — 使用 Cursor SDK 单次调用做解析，并写入 `AiTask`。
- `POST /documents/:id/workbench/parse-with-kimi` — 使用既有 Kimi 路径解析。
- `POST /documents/:id/workbench/compare-with-cursor`
- `POST /documents/:id/workbench/compare-with-kimi`
- `POST /documents/:id/workbench/extract-candidates-with-cursor` — Step4a 候选提取，只调用候选提取提示词并输出 `candidates`。
- `POST /documents/:id/workbench/extract-candidates-with-kimi` — Step4a 候选提取，复用 Kimi 两阶段链路中的候选提取阶段。
- `POST /documents/:id/workbench/merge-candidates-with-cursor` — Step4b 全局归并，只调用全局归并提示词，输入 4a `candidates` 并输出 `changes` 与 `commitPreview`；此接口不直接写入功能库。
- `POST /documents/:id/workbench/merge-candidates-with-kimi` — Step4b 全局归并，复用 Kimi 两阶段链路中的归并阶段，返回 `commitPreview` 供确认写入。
- `POST /documents/:id/workbench/commit-extract` — Step4b 确认写入。读取已成功保存的 4b `AiTask`，按用户确认的 `targetSelections` 将新增、修改、删除写入功能树与功能内容块，并同步写入知识分片与当前知识快照。

`commit-extract` 请求体：

```json
{
  "taskId": "4b-ai-task-id",
  "inputs": [
    {
      "id": "artifact-id",
      "label": "展示名称",
      "source": "来源说明，可选",
      "content": "参与写入知识快照的完整文本"
    }
  ],
  "targetSelections": [
    {
      "changeIndex": 0,
      "featureId": "用户确认的目标功能ID"
    },
    {
      "changeIndex": 1,
      "createNew": true
    }
  ]
}
```

说明：工作台步骤用于调试/对比两条 LLM 路径；与主队列 Step 命名对应但不等价于自动流水线的一次完整 Job。功能提取在工作台中拆为 4a/4b 两步，4b 执行完成后仅生成待写入预览，用户确认 `commit-extract` 后才会写入正式功能库、功能内容块、知识分片与当前知识快照。旧的单次 `extract-with-cursor` / `extract-with-kimi` 不再作为前端入口使用。

#### PUT `/documents/:id`

编辑文档元数据并可选重新上传文件（业务约束以接口校验为准）。

限制示例：`success`、`processing` 等进行中状态可能不可编辑（详见代码）。

#### PUT `/documents/:id/retry`

重试失败文档（适用于流水线失败类状态，以前端与后端校验为准）。

#### POST `/documents/:id/steps/:step/retry`

Path：

- `step`: `parse` | `compare` | `extract` | `graph`

说明：

- `parse` 通常需要重新上传文件或保证前置输入可用。
- `compare`、`extract`、`graph` 会尝试从 `AiTask.resumeContext` 或数据库当前状态恢复。

#### GET `/documents/:id/download`

下载原始上传文档。

#### DELETE `/documents/:id`

删除文档及相关任务数据（实现细节见路由）。

---

### 6.6 AI 任务模块

#### GET `/ai-tasks?docId=:docId`

返回文档各步骤状态。

响应示例：

```json
{
  "success": true,
  "data": [
    {
      "stepIndex": 3,
      "step": "extract",
      "stepLabel": "功能提取",
      "taskId": "uuid",
      "status": "success",
      "attempt": 1,
      "maxAttempts": 5,
      "error": null,
      "result": {
        "changeCount": 12
      },
      "canRetry": false
    }
  ]
}
```

#### POST `/ai-tasks/:taskId/retry`

手动重试失败步骤，并异步继续执行后续步骤。

---

### 6.7 全量功能库模块

#### GET `/features?productLineId=:id&search=:keyword`

`productLineId` 必填；`search` 可选，按节点名称模糊过滤。

返回产品线功能树，节点包含：

- `children`
- `histories`
- `images`（由当前知识快照与节点名称启发式关联的图片 URL 列表）
- `contentBlocks`（结构化内容块：概述/截图/规则/字段/API 等）

#### GET `/features/:id/history`

返回单个功能节点版本历史。

#### POST `/features`

手动新增功能节点。

#### PUT `/features/:id`

手动编辑功能节点。

#### PUT `/features/:id/move`

拖拽调整节点位置或父级：

```json
{
  "parentId": "uuid-or-null",
  "index": 0
}
```

- `parentId` 为 `null` 表示移动到根层；索引为同级排序位置（从 0 开始）。
- 禁止将节点移动到自己或自己的后代下。

#### DELETE `/features/:id`

软删除功能节点；父节点删除会级联处理子孙节点。

---

### 6.8 冲突检测模块

#### GET `/conflicts`

Query：

- `productLineId`
- `status`: `pending` | `resolved`

#### GET `/conflicts/:id`

返回冲突工单详情、冲突条目、文档内容、最近一次比对元数据。

#### PUT `/conflicts/:id/items/:itemId/resolve`

```json
{
  "resolutionText": "人工处理方案",
  "ignored": false
}
```

忽略冲突：

```json
{
  "ignored": true
}
```

说明：

- `ignored=false` 时必须填写 `resolutionText`。
- `ignored=true` 时系统自动构造保留双方文本的 `resolutionText`。
- 所有条目解决后，文档状态进入 `processing`，后台触发冲突后合并与 Step4。

---

### 6.9 知识问答模块

#### POST `/qa/ask`

基于产品线知识库问答。

```json
{
  "productLineId": "uuid",
  "question": "这个产品线有哪些融资申请规则？",
  "sessionId": "uuid-optional"
}
```

响应：

```json
{
  "success": true,
  "data": {
    "answer": "回答内容",
    "citations": [],
    "degraded": false,
    "sessionId": "uuid"
  }
}
```

说明：

- 未传 `sessionId` 时自动创建会话。
- 仅基于 `KnowledgeChunk` / `KnowledgeFact` 检索结果回答。
- 若没有足够证据，返回 `degraded=true`。

---

### 6.10 会话上下文模块

#### POST `/chat-sessions`

```json
{
  "productLineId": "uuid-optional",
  "title": "会话标题"
}
```

#### GET `/chat-sessions/:id`

返回会话与最近 200 条消息。

#### POST `/chat-sessions/:id/messages`

```json
{
  "role": "user",
  "content": "消息内容",
  "forceCompact": false
}
```

说明：

- `forceCompact=true` 可手动触发上下文压缩。
- 当前接口是底层能力演示接口，不等同完整聊天产品页。

---

### 6.11 平台参数配置模块

> 仅 `admin` 可访问。

#### GET `/platform-settings`

返回平台参数列表。敏感参数会被掩码。

响应：

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "key": "KIMI_MODEL",
        "value": "kimi-k2.5",
        "isSecret": false,
        "updatedAt": "2026-04-28T00:00:00.000Z",
        "updatedBy": "uuid"
      },
      {
        "key": "KIMI_API_KEY",
        "value": "********",
        "isSecret": true,
        "updatedAt": "2026-04-28T00:00:00.000Z",
        "updatedBy": "uuid"
      }
    ]
  }
}
```

#### PUT `/platform-settings`

```json
{
  "KIMI_API_KEY": "sk-xxx",
  "KIMI_BASE_URL": "https://api.moonshot.cn/v1",
  "KIMI_MODEL": "kimi-k2.5",
  "KIMI_TIMEOUT_MS": "600000",
  "KIMI_TEMPERATURE": "1"
}
```

说明：

- 支持部分更新。
- `KIMI_API_KEY` 为空字符串表示不修改。
- 保存非空 `KIMI_API_KEY` 前必须配置 `PLATFORM_SETTINGS_SECRET`。
- 保存后调用 `applyPlatformSettingsToProcessEnv()`，当前进程立即生效。

---

### 6.12 LLM 提示词日志模块

> 仅 `admin` 可访问。

#### GET `/llm-prompt-debug-logs/status`

返回提示词日志写入开关状态。

```json
{
  "success": true,
  "data": {
    "enabled": true,
    "hint": "设置环境变量 LLM_PROMPT_DEBUG_LOG=1（或 true）后..."
  }
}
```

#### GET `/llm-prompt-debug-logs`

Query：

- `page`: 默认 `1`
- `pageSize`: 默认 `20`，最大 `50`
- `trigger`: 按触发功能模糊搜索
- `source`: 按来源模糊搜索

列表不返回完整 prompt，只返回摘要字段：

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "uuid",
        "actorUserId": "system",
        "actorUsername": "后台文档流水线",
        "source": "document-job",
        "trigger": "Step4b-全局归并",
        "productLineId": "uuid",
        "documentId": "uuid",
        "chatSessionId": null,
        "model": "kimi-k2.5",
        "temperature": 1,
        "requestCharCount": 10078,
        "createdAt": "2026-04-28T00:00:00.000Z"
      }
    ],
    "total": 1,
    "page": 1,
    "pageSize": 20
  }
}
```

#### GET `/llm-prompt-debug-logs/:id`

返回完整日志记录，包括：

- `systemPrompt`
- `userContent`
- `model`
- `temperature`
- `source`
- `trigger`
- `actorUserId`
- `actorUsername`
- `productLineId`
- `documentId`
- `chatSessionId`

---

### 6.13 Cursor SDK 调试模块

> 挂载路径：`/api/cursor-sdk-test`。**仅 `admin`** 可访问；需在服务端配置 Cursor SDK 相关环境变量（详见部署说明与 `cursorSdkTest.service.ts`）。

#### GET `/cursor-sdk-test/status`

返回 SDK 是否已配置、是否可用等状态摘要。

#### POST `/cursor-sdk-test/one-shot`

单次调用（非会话）。Body（节选）：

- `prompt`（必填）
- `materials`（可选）：`[{ title?, content }]`
- `model`、`cwd`、`includeConversation`（可选）

#### GET `/cursor-sdk-test/sessions`

列出当前进程内维护的调试会话列表。

#### POST `/cursor-sdk-test/sessions`

创建会话。可选 `initialPrompt` 及与 `one-shot` 相同的通用选项。

#### POST `/cursor-sdk-test/sessions/resume`

恢复外部 `agentId` 对应的会话。Body：`agentId`，可选 `model`。

#### POST `/cursor-sdk-test/sessions/:sessionId/messages`

向会话发送一条消息。Body：`message`，可选 `materials`、`model`、`includeConversation`。

#### DELETE `/cursor-sdk-test/sessions/:sessionId`

关闭并移除会话。

---

### 6.14 功能库 AI 模块

> 挂载路径：`/api/feature-library-ai`。需登录；按 **产品线维度** 校验 `productLineId` 是否在用户可见范围内。

#### POST `/feature-library-ai/search`

基于产品线全量功能树与内容块检索与问题相关的结构化上下文。

```json
{
  "productLineId": "uuid",
  "question": "用户问题",
  "limit": 12
}
```

#### POST `/feature-library-ai/ask-with-cursor`

在同上检索得到上下文后，调用 Cursor SDK **单次执行**生成回答（内部依赖 Cursor SDK 可用性）；响应包含检索上下文与模型输出摘要。

---

## 7. WebSocket 事件

### 连接与鉴权

- 前端（见 `frontend`）通常使用 **`socket.io-client`**，与 HTTP **同源反向代理**到后端 Socket.IO；连接选项可传入 **`auth: { token: '<JWT>' }`**（与 REST 使用的登录 Token 一致），便于后续扩展。
- **现状说明（对接请务必知晓）**：当前仓库 **`src/index.ts` 未挂载 `io.use` 握手鉴权**，Socket 连接到达后即接受订阅事件；**请勿依赖 WS 层实现权限隔离**。权限仍以 **REST API**（Bearer Token）为准；敏感操作建议仅在登录后的前端页内使用 WS，或在网关/反向代理层收紧来源。**若在生产暴露公网，建议补充 Socket.IO 中间件校验 JWT 后再订阅房间。**
- 建立连接后通过下方事件订阅房间。

### 房间订阅

客户端连接后可订阅：

```ts
socket.emit('subscribe:productLine', productLineId)
socket.emit('subscribe:doc', docId)
```

取消订阅：

```ts
socket.emit('unsubscribe:productLine', productLineId)
socket.emit('unsubscribe:doc', docId)
```

### `documentStatusUpdate`

文档状态变化推送。

```json
{
  "docId": "uuid",
  "status": "processing",
  "conflictId": "uuid-optional",
  "conflictStatus": "resolved"
}
```

### `aiTaskProgress`

AI 步骤进度推送。

```json
{
  "docId": "uuid",
  "step": "extract",
  "stepLabel": "功能提取",
  "stepIndex": 3,
  "event": "started",
  "attempt": 1,
  "maxAttempts": 5,
  "taskId": "uuid",
  "error": "optional",
  "payload": {
    "changeCount": 12
  }
}
```

---

## 8. 错误码说明

### HTTP 状态与典型场景

| HTTP 状态 | 场景 |
|---|---|
| `400` | 参数校验失败、状态不允许、业务前置条件不满足 |
| `401` | 未登录、Token 无效、用户被禁用 |
| `403` | 无权限访问产品线或管理员接口 |
| `404` | 资源不存在；或请求路径不在路由表中（全局 404 处理器） |
| `409` | 资源冲突：如数据库唯一约束（`P2002` → `DB_UNIQUE_CONFLICT`）；或业务层 `ConflictError`（`code: CONFLICT`） |
| `429` | 触发限流（见 §0.7） |
| `500` | 未处理异常或第三方依赖异常；响应会返回原始错误原因（`error` / `rawError`）便于定位 |
| `502` | 部分外部依赖失败时由业务包装返回（例如 Cursor SDK 调用失败 `CURSOR_SDK_CALL_FAILED`） |

### 响应字段 `error` 与 `code`

业务错误经统一 `errorHandler` 输出时，常见 `code` 包括：

| `code` | 说明 |
|--------|------|
| `VALIDATION_ERROR` | 参数或业务校验失败（HTTP 多为 400） |
| `UNAUTHORIZED` | 未授权（401） |
| `FORBIDDEN` | 禁止访问（403） |
| `NOT_FOUND` | 资源不存在（404） |
| `CONFLICT` | 业务冲突（409，`ConflictError`） |
| `DB_UNIQUE_CONFLICT` | 唯一约束冲突（409，Prisma `P2002`） |
| `UNHANDLED_ERROR` 或原始异常 code | 未捕获异常（500），响应会暴露原始错误原因 |
| `CURSOR_SDK_LOAD_FAILED` / `CURSOR_SDK_CALL_FAILED` | Cursor SDK 加载或调用失败（5xx） |

未使用 `AppError` 的全局 404 响应一般 **只有** `error` 字符串，**无** `code`。

LLM 常见错误归类：

| 分类 | 说明 |
|---|---|
| `before_response` | 请求未正常获得响应，如网络错误、504、429 |
| `after_response_parse` | 已获得响应但 JSON 解析失败、空响应、截断 |
| `coverage_incomplete` | 覆盖检查不完整 |

---

## 9. 环境配置与启动

### 9.1 后端环境变量

核心变量：

```env
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/pm_platform_ai
REDIS_URL=redis://localhost:6379
JWT_SECRET=change-me
PORT=3000

# 平台参数敏感值加密密钥
PLATFORM_SETTINGS_SECRET=change-me-long-random-secret

# 是否写入完整 LLM prompt 日志（便于排查）
LLM_PROMPT_DEBUG_LOG=1

# 限流
DISABLE_RATE_LIMIT=false
RATE_LIMIT_GLOBAL_MAX=3000
RATE_LIMIT_LOGIN_MAX=20
RATE_LIMIT_AI_MAX=30
```

LLM 参数建议优先通过“平台参数配置”页面维护：

```env
KIMI_API_KEY=
KIMI_BASE_URL=https://api.moonshot.cn/v1
KIMI_MODEL=kimi-k2.5
KIMI_TIMEOUT_MS=600000
KIMI_TEMPERATURE=1
```

### 9.2 本地启动

启动依赖：

```bash
docker compose -f docker-compose.dev.yml up -d
```

后端：

```bash
npm install
npm run db:generate
npm run build
npm run dev
```

前端：

```bash
cd frontend
npm install --legacy-peer-deps
npm run dev
```

### 9.3 迁移注意

近期关键迁移：

- `20260423095600_add_productline_type_platform`
- `20260427000200_add_chat_sessions`
- `20260427000300_add_knowledge_tables`
- `20260427000400_add_platform_settings`
- `20260428100000_sync_document_status_ai_task_enums`
- `20260428120000_add_llm_prompt_debug_logs`
- `20260428145100_add_conflict_item_ignored`

---

*文档更新时间：2026-05-11 | 对应文档版本见文首（当前 v1.3）；接口行为以仓库 `src/` 为准。*
