# 产品线管理平台 — 后端架构与完整 API 文档

> **版本**: v1.1 | **技术栈**: Node.js + TypeScript + Express + Prisma + PostgreSQL + Redis + BullMQ + Socket.IO + Neo4j + Kimi K2.5
>
> **说明**：自 v1.2 起，**完整、与当前代码同步的 API 与架构说明**在仓库根目录 `API_DOCS_v1.2.md` 中维护（见该文件头版本号，如 v1.3）。本文件保留 v1.1 结构，便于对照历史；新增路由请以 `API_DOCS_v1.2.md` 与 `src/index.ts` 为准。

---

## 目录

1. [整体架构](#1-整体架构)
2. [目录结构](#2-目录结构)
3. [数据模型](#3-数据模型)
4. [Kimi K2.5 分步调用流程](#4-kimi-k25-分步调用流程)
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
7. [WebSocket 事件](#7-websocket-事件)
8. [错误码说明](#8-错误码说明)
9. [环境配置与启动](#9-环境配置与启动)

---

## 1. 整体架构

```
┌─────────────────────────────────────────────────────────────────┐
│                    前端 React + TypeScript                        │
│     仪表盘 │ 产品线 │ 功能库 │ 迭代管理 │ 冲突检测               │
└──────────────────────────┬──────────────────────────────────────┘
                           │ HTTP REST + WebSocket
┌──────────────────────────▼──────────────────────────────────────┐
│                   Express 后端服务                                │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌─────────────────┐ │
│  │ Auth MW  │  │ Rate Lmt │  │ Helmet   │  │ CORS            │ │
│  └──────────┘  └──────────┘  └──────────┘  └─────────────────┘ │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  Routes                                                   │   │
│  │  /auth  /users  /dashboard  /product-lines  /documents    │   │
│  │  /ai-tasks  /features  /conflicts                        │   │
│  └──────────────────────────────────────────────────────────┘   │
│  ┌─────────────────────┐  ┌───────────────────────────────────┐ │
│  │  Socket.IO Server   │  │  BullMQ Worker                    │ │
│  │  (实时状态推送)      │  │  (文档 AI + 图谱异步任务)         │ │
│  └─────────────────────┘  └───────────────────────────────────┘ │
└──────────┬─────────────────────────┬───────────────────────────┘
           │                         │
    ┌──────▼──────┐          ┌───────▼──────┐
    │ PostgreSQL  │          │  Redis       │
    │ (主数据库)   │          │  (任务队列)   │
    └─────────────┘          └──────────────┘
                                     │
                            ┌────────▼────────┐
                            │  Kimi K2.5 API  │
                            │ (moonshot.ai)   │
                            │  分 5 步调用     │
                            └─────────────────┘
```

---

## 2. 目录结构

```
backend/
├── prisma/
│   ├── schema.prisma          # 数据模型定义（含用户、文档、AI 任务、知识状态等核心模型）
│   └── seed.ts                # 初始化管理员账号与示例数据
│
├── src/
│   ├── index.ts               # 入口：Express + Socket.IO + Worker 启动
│   │
│   ├── types/
│   │   └── index.ts           # 全局 TypeScript 类型定义
│   │
│   ├── middleware/
│   │   └── auth.ts            # JWT 认证 + 产品线维度权限中间件 + 状态校验
│   │
│   ├── utils/
│   │   ├── logger.ts          # Winston 日志
│   │   ├── prisma.ts          # Prisma 单例
│   │   ├── errors.ts          # 自定义错误类 + 全局错误处理
│   │   └── documentParser.ts  # 文档解析工具
│   │
│   ├── services/
│   │   └── kimi.service.ts    # Kimi K2.5 分步调用（Step 1~5）+ Files API
│   │
│   ├── jobs/
│   │   └── documentProcessor.ts  # BullMQ Worker：文档 AI 处理主流程
│   │
│   └── routes/
│       ├── auth.ts            # 认证相关接口
│       ├── users.ts           # 用户管理接口 (CRUD)
│       ├── dashboard.ts       # 仪表盘统计接口
│       ├── productLines.ts    # 产品线 CRUD 接口
│       ├── documents.ts       # 文档上传与管理接口
│       ├── aiTasks.ts         # AI 任务查询与手动重试接口
│       ├── features.ts        # 全量功能库 CRUD 接口
│       └── conflicts.ts       # 冲突工单管理接口
│
├── package.json
├── tsconfig.json
└── .env.example
```

---

## 3. 数据模型

### ER 图（简化）

```
User ────────────── UserProductLine ────────────── ProductLine
 id                  userId (FK)                    id
 username            productLineId (FK)             name
 passwordHash                                       owners[]
 role (admin/pm)                                   currentMergedContent
 status (active/disabled)                          version (乐观锁)
                                                   isProcessing
                                                   deletedAt (软删除)
                              │
                    ┌─────────┼─────────┐
                    ▼         ▼         ▼
                Document   Feature  ConflictOrder
                 id          id         id
                 fileName    name       docId (FK)
                 fileId      parentId   status
                 status      type     items[]
                 parsedContent status
                 summary     histories[]
                 aiTasks[]
```

### 文档状态流转

```
上传文件 (Sync)
    │
    ▼
[waiting/pending_execution] ──→ 队列调度 ──→ [processing]
                                              │
                                              ▼
                                    Step1(解析) → Step2(比对)
                                              │
                         ┌────────────────────┴────────────────────┐
                         │ 有冲突                                  │ 无冲突
                         ▼                                         ▼
                    [conflict]                               Step3(合并)
                    等待人工审核                                  │
                         │                                        ▼
                         ▼                                   Step4(提取)
               全部条目确认并继续处理                              │
                         │                                        ▼
                         └──────────────→ Step4(提取) → [graph_processing]
                                                            │
                                      ┌─────────────────────┴─────────────────────┐
                                      │ 图谱成功                                   │ 图谱失败
                                      ▼                                            ▼
                                  [success]                                   [graph_failed]

解析 / 比对 / 合并 / 提取阶段异常 → [failed] → 可手动重试
```

最新上传入口已调整为“先预处理、后手动触发 AI”：

```
上传文件
  │
  ▼
[preprocessing] 文档转 Markdown + 图片落盘
  │
  ├─ 失败 → [failed]，preprocessStatus=failed，记录 preprocessError
  │
  ▼
[waiting_ai] 预处理完成，等待用户点击“开始 AI 处理”
  │
  ▼
POST /documents/:id/start-ai-processing
  │
  ▼
[waiting] → BullMQ → [processing] → Step1/Step2/Step4/Step5
```

---

## 4. Kimi K2.5 分步调用流程

> **核心设计原则**：每次 Kimi 调用只做一件事，JSON 格式输出，低温（temperature=0.1），失败记录到 `ai_tasks` 表便于排查。

（此章节内容保持不变，详见 v3.0 文档）

---

## 5. 异步任务队列

**技术**: BullMQ + Redis

| 配置项 | 值 |
|--------|-----|
| 队列名 | `doc-pl-{productLineId}` (按产品线隔离) |
| 并发模式 | 串行 (Concurrency=1) |
| 最大重试 | 3次（应用层指数退避） |
| Job 超时 | 5分钟 |

**同产品线并发控制**:
- 按产品线创建独立队列，保证文档按上传顺序 FIFO 处理。
- `ProductLine.isProcessing = true` 锁定产品线 UI 交互。
- 任务完成/失败均释放锁（`isProcessing = false`）。

---

## 6. API 接口文档

### 公共约定

**Base URL**: `http://localhost:3000/api`

**认证**: 除登录接口外，所有接口需携带 JWT Token：
```
Authorization: Bearer <token>
```

**通用响应格式**:
```json
{
  "success": true,
  "data": { ... }
}
```
```json
{
  "success": false,
  "error": "错误信息",
  "code": "ERROR_CODE"
}
```

---

### 6.1 认证模块

**权限模型**:
- 角色仅包含 `admin`（管理员）和 `pm`（产品经理）
- 用户管理接口仅 `admin` 可见并可操作
- `admin` 具有所有功能权限和全量数据权限
- `pm` 具有除用户管理外的其他功能权限，且仅可访问所属产品线数据
- **状态控制**: 若用户 `status=disabled`，任何接口调用均返回 401。

#### POST `/auth/login` — 用户登录

**Request Body**:
```json
{
  "username": "pm_demo",
  "password": "123456"
}
```

**Response 200**:
```json
{
  "success": true,
  "data": {
    "token": "eyJhbGci...",
    "user": {
      "id": "uuid",
      "username": "pm_demo",
      "role": "pm",
      "productLineIds": ["uuid1", "uuid2"]
    }
  }
}
```

#### PUT `/auth/password` — 修改当前用户密码 🔒Login

**Request Body**:
```json
{
  "oldPassword": "旧密码",
  "newPassword": "新密码(>=6位)"
}
```

---

### 6.2 用户管理模块 🔒Admin (New)

> 仅管理员可访问。

#### GET `/users` — 获取用户列表

**Query Params**:
- `page`: 页码 (默认1)
- `pageSize`: 每页数量 (默认20)
- `keyword`: 按用户名搜索 (可选)

**Response 200**:
```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "uuid",
        "username": "pm_001",
        "role": "pm",
        "status": "active",
        "productLineIds": ["uuid1"],
        "createdAt": "...",
        "updatedAt": "..."
      }
    ],
    "total": 10,
    "page": 1,
    "pageSize": 20
  }
}
```

#### POST `/users` — 创建新用户

**Request Body**:
```json
{
  "username": "new_user",
  "password": "InitialPassword123",
  "role": "pm",
  "productLineIds": ["uuid1"] // 仅 pm 角色需要
}
```

**Response 201**: 返回创建的用户对象。

#### PUT `/users/:id` — 编辑用户

**Request Body** (字段可选):
```json
{
  "username": "updated_name",
  "role": "admin", // 若改为 admin，productLineIds 将被清空
  "password": "NewPassword", // 仅需重置密码时传
  "productLineIds": []
}
```

#### PUT `/users/:id/status` — 启用/禁用用户

**Request Body**:
```json
{
  "status": "disabled" // or "active"
}
```

**Response 200**:
```json
{
  "success": true,
  "message": "用户已禁用",
  "data": { "status": "disabled" }
}
```

---

### 6.3 仪表盘模块

#### GET `/dashboard/stats` — 获取统计卡片数据
#### GET `/dashboard/recent-documents` — 最近上传文档
#### GET `/dashboard/pending-conflicts` — 待处理冲突工单列表

（详情同 v1.0）

---

### 6.4 产品线模块

#### GET `/product-lines` — 获取产品线列表
 
**Query Params**:
- `q`: 按产品线名称或负责人搜索（可选）

**Response 200**:
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "name": "支付产品线",
      "owners": ["张三", "李四"],
      "description": "产品线描述",
      "currentMergedContent": "<p>...</p>",
      "isProcessing": false,
      "version": 3,
      "documentCount": 12,
      "featureCount": 156,
      "createdAt": "2026-03-01T10:00:00.000Z",
      "updatedAt": "2026-03-20T08:30:00.000Z"
    }
  ]
}
```

#### GET `/product-lines/:id` — 获取单个产品线详情
#### POST `/product-lines` — 新建产品线
#### PUT `/product-lines/:id` — 编辑产品线
#### PUT `/product-lines/:id/merged-content` — 人工编辑合并文档
#### POST `/product-lines/:id/generate-baseline` — 按知识快照生成基线
#### GET `/product-lines/:id/download` — 下载当前基线文档
#### DELETE `/product-lines/:id` — 软删除产品线

#### PUT `/product-lines/:id/merged-content` — 人工编辑合并文档

**Request Body**:
```json
{
  "content": "<p>最新基线 HTML</p>"
}
```

**说明**:
- `content` 必须为 HTML 富文本。
- 该接口仅更新当前基线内容，不触发 AI 重新分析。

#### POST `/product-lines/:id/generate-baseline` — 按知识快照生成基线

**Request Body**: 无

**前置条件**:
- 当前产品线至少存在 2 条有效知识分片，否则返回：
```json
{
  "success": false,
  "error": "当前有效知识分片不足 2 条，无法生成基线"
}
```

**Response 200**:
```json
{
  "success": true,
  "data": {
    "content": "<h1>自动生成的基线 HTML</h1>",
    "coverage": {
      "groupCount": 4,
      "coveredKeys": ["账号.登录", "订单.退款"]
    },
    "chunkCount": 12
  },
  "message": "基线已按知识快照生成，图谱任务已异步触发"
}
```

**说明**:
- 成功后会更新 `currentMergedContent`，并使 `version + 1`。
- 该接口会异步触发图谱清理与重建，但不会额外推送专门的基线生成 WebSocket 事件。

#### GET `/product-lines/:id/download` — 下载当前基线文档

**说明**:
- 当存在 `currentMergedContent` 时，将基线 HTML 包装并转换为 `.docx` 下载。
- 若当前无基线内容，返回错误：`该产品线暂无基线文档内容可下载`。

---

### 6.5 迭代文档模块

#### GET `/documents` — 获取文档列表

**Query Params**:
- `productLineId`: 按产品线过滤（可选）
- `page`: 页码，默认 `1`
- `pageSize`: 每页数量，默认 `20`

**status 枚举**: `waiting` | `pending_execution` | `preprocessing` | `waiting_ai` | `processing` | `conflict` | `success` | `failed` | `graph_processing` | `graph_failed`

**Response 200**:
```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "uuid",
        "productLineId": "uuid",
        "productLineName": "支付产品线",
        "projectName": "收银台升级",
        "jiraNumbers": ["PAY-101"],
        "fileName": "v2.docx",
        "fileUrl": "/uploads/1742440000000_v2.docx",
        "fileType": "docx",
        "status": "waiting_ai",
        "preprocessStatus": "completed",
        "preprocessedMarkdown": "# 需求文档\n\n...",
        "preprocessError": null,
        "summary": "补充退款审批能力",
        "errorMessage": null,
        "retryCount": 1,
        "createdAt": "2026-03-20T08:30:00.000Z",
        "updatedAt": "2026-03-20T08:40:00.000Z",
        "aiTasks": [
          {
            "id": "uuid",
            "type": "compare",
            "status": "success",
            "error": null
          }
        ]
      }
    ],
    "total": 1,
    "page": 1,
    "pageSize": 20
  }
}
```

#### GET `/documents/:id` — 获取单个文档详情

**说明**:
- 返回文档完整信息、`parsedContent` 以及按时间排序的 `aiTasks`。

#### POST `/documents` — 上传需求文档 📎Multipart

**Request Body**:
- `file`: `.docx` / `.pdf` / `.md` / `.html` / `.htm`
- `productLineId`: UUID
- `projectName`: String
- `jiraNumbers`: JSON String 或逗号分隔字符串
- `summary`: String（可选）

**流程变更说明**:
1. 文件同步写入本地 `public/uploads`。
2. 数据库创建记录，状态为 `preprocessing`，`preprocessStatus=processing`。
3. 后台异步执行文档预处理：转换 Markdown，提取图片至 `public/uploads/document-assets/{documentId}/images/`，并在 Markdown 中写入 `/uploads/document-assets/{documentId}/images/...`。
4. 预处理完成后状态变为 `waiting_ai`，不会自动进入 AI Step1。
5. 用户显式调用 `POST /documents/:id/start-ai-processing` 后才进入原有 BullMQ AI 流水线。

**Response 201**:
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "status": "preprocessing",
    "message": "文档上传成功，正在预处理为 Markdown"
  }
}
```

#### POST `/documents/:id/start-ai-processing` — 手动开始 AI 流水线

**说明**:
- 仅允许在 `preprocessStatus=completed` 且存在 `preprocessedMarkdown` 后调用。
- 调用后文档先重置为 `waiting` 并进入原有产品线 BullMQ 队列。
- Worker 优先使用 `preprocessedMarkdown` 作为 Step1 输入；若历史文档没有预处理内容，仍回退到原有 `fileId` 获取内容。

#### POST `/documents/:id/repreprocess` — 重新执行文档预处理

**说明**:
- 用于预处理失败或需要重新生成 Markdown 的场景。
- 会将状态重置为 `preprocessing`，并基于当前 `fileUrl` 重新生成 Markdown 与图片资源。

#### PUT `/documents/:id` — 编辑文档并重新进入比对队列

**说明**:
- 支持修改 `projectName`、`jiraNumbers`、`summary`，也可重新上传文件。
- 当前仅允许在非 `success`、非 `processing` 状态下编辑。
- 若重新上传文件，文档状态会重置为 `preprocessing` 并重新生成 Markdown；仅修改元数据不会自动入队。

#### PUT `/documents/:id/retry` — 重试处理失败的文档

**说明**:
- 仅 `failed` 或 `graph_failed` 状态可用。
- 可选重新上传文件；若未上传则复用原有文件信息。
- 若存在排在前面的未完成文档，则拒绝重试。

#### POST `/documents/:id/steps/:step/retry` — 手动重试失败步骤

**Path Params**:
- `step`: `parse` | `compare` | `extract` | `graph`

**说明**:
- 仅 `failed` 或 `graph_failed` 状态文档可触发。
- `graph` 步骤会将文档状态重置为 `graph_processing`，其他步骤重置为 `processing`。
- 若存在排在前面的未完成文档，则拒绝重试。

#### GET `/documents/:id/download` — 下载原始上传文档

**说明**:
- 从服务器当前保存的原始文件路径下载。
- 若物理文件不存在，将返回错误。

#### DELETE `/documents/:id` — 删除文档

---

### 6.6 AI 任务模块

#### GET `/ai-tasks` — 查询文档 AI 步骤状态

**Query Params**:
- `docId`: 文档 ID（必填）

**Response 200**:
```json
{
  "success": true,
  "data": [
    {
      "stepIndex": 1,
      "step": "parse",
      "stepLabel": "文档解析",
      "taskId": "uuid",
      "status": "success",
      "attempt": 1,
      "maxAttempts": 3,
      "error": null,
      "result": {},
      "startedAt": "2026-03-20T08:30:00.000Z",
      "finishedAt": "2026-03-20T08:31:00.000Z",
      "canRetry": false
    }
  ]
}
```

#### POST `/ai-tasks/:taskId/retry` — 手动重试失败步骤

**说明**:
- 仅支持 `compare`、`merge`、`extract`、`graph` 等最终失败步骤。
- `parse` 失败需重新上传文件，不支持通过该接口直接恢复。
- 接口会先返回成功，再异步执行对应步骤及其后续流程。

---

### 6.7 全量功能库模块

#### GET `/features` — 获取功能树
#### POST `/features` — 手动新增功能节点
#### PUT `/features/:id` — 手动编辑功能节点
#### DELETE `/features/:id` — 手动删除功能节点

（详情同 v1.0）

---

### 6.8 冲突检测模块

#### GET `/conflicts` — 获取冲突工单列表
#### GET `/conflicts/:id` — 获取冲突工单详情
#### PUT `/conflicts/:id/items/:itemId/resolve` — 确认解决单条冲突

（详情同 v1.0）

---

## 7. WebSocket 事件

（详情同 v1.0）

---

## 8. 错误码说明

（详情同 v1.0）

---

## 9. 环境配置与启动

### Kimi K2.5 API Key 获取
1. 访问 https://platform.moonshot.ai
2. 注册账号并充值
3. 创建 API Key，填入 `.env` 的 `KIMI_API_KEY`

---

*文档更新时间：2026-03-31 | 对应 PRD v4.2*
