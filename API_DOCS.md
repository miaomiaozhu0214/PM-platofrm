# 产品线管理平台 — 后端架构与完整 API 文档

> **版本**: v1.0 | **技术栈**: Node.js + TypeScript + Express + Prisma + PostgreSQL + Redis + BullMQ + Socket.IO + Kimi K2.5

---

## 目录

1. [整体架构](#1-整体架构)
2. [目录结构](#2-目录结构)
3. [数据模型](#3-数据模型)
4. [Kimi K2.5 分步调用流程](#4-kimi-k25-分步调用流程)
5. [异步任务队列](#5-异步任务队列)
6. [API 接口文档](#6-api-接口文档)
   - [认证模块](#61-认证模块)
   - [仪表盘模块](#62-仪表盘模块)
   - [产品线模块](#63-产品线模块)
   - [迭代文档模块](#64-迭代文档模块)
   - [全量功能库模块](#65-全量功能库模块)
   - [冲突检测模块](#66-冲突检测模块)
   - [用户管理模块](#67-用户管理模块)
7. [WebSocket 事件](#7-websocket-事件)
8. [错误码说明](#8-错误码说明)
9. [环境配置与启动](#9-环境配置与启动)

---

## 1. 整体架构

```
┌─────────────────────────────────────────────────────────────────┐
│                    前端 React + TypeScript                        │
│  仪表盘 │ 产品线 │ 功能库 │ 迭代管理 │ 冲突检测 │ 用户管理(Admin)│
└──────────────────────────┬──────────────────────────────────────┘
                           │ HTTP REST + WebSocket
┌──────────────────────────▼──────────────────────────────────────┐
│                   Express 后端服务                                │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌─────────────────┐ │
│  │ Auth MW  │  │ Role MW  │  │ Helmet   │  │ CORS / RateLmt  │ │
│  └──────────┘  └──────────┘  └──────────┘  └─────────────────┘ │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  Routes                                                   │   │
│  │  /auth  /dashboard  /product-lines  /documents           │   │
│  │  /features  /conflicts  /users (Admin Only)              │   │
│  └──────────────────────────────────────────────────────────┘   │
│  ┌─────────────────────┐  ┌───────────────────────────────────┐ │
│  │  Socket.IO Server   │  │  BullMQ Worker                    │ │
│  │  (实时状态推送)      │  │  (文档 AI 处理异步任务)           │ │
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
                             │  分 4 步调用     │
                             └─────────────────┘
```

---

## 2. 目录结构

```
backend/
├── prisma/
│   ├── schema.prisma          # 数据模型定义（9张表）
│   └── seed.ts                # 初始化管理员账号与示例数据
│
├── src/
│   ├── index.ts               # 入口：Express + Socket.IO + Worker 启动
│   │
│   ├── types/
│   │   └── index.ts           # 全局 TypeScript 类型定义（含角色枚举）
│   │
│   ├── middleware/
│   │   ├── auth.ts            # JWT 认证中间件（Token 校验 + 用户信息注入）
│   │   └── role.ts            # 角色权限中间件（Admin/PM 鉴权 + 产品线数据过滤）
│   │
│   ├── utils/
│   │   ├── logger.ts          # Winston 日志
│   │   ├── prisma.ts          # Prisma 单例
│   │   ├── errors.ts          # 自定义错误类 + 全局错误处理
│   │   └── documentParser.ts  # docx/pdf 文本提取 + 功能树摘要生成
│   │
│   ├── services/
│   │   └── kimi.service.ts    # Kimi K2.5 分步调用（Step 1~4）
│   │
│   ├── jobs/
│   │   └── documentProcessor.ts  # BullMQ Worker：文档 AI 处理主流程
│   │
│   └── routes/
│       ├── auth.ts            # 认证相关接口（登录、修改密码、获取当前用户）
│       ├── dashboard.ts       # 仪表盘统计接口（按角色过滤数据）
│       ├── productLines.ts    # 产品线 CRUD 接口（PM 仅可见所属产品线）
│       ├── documents.ts       # 文档上传与管理接口（PM 仅可操作所属产品线文档）
│       ├── features.ts        # 全量功能库 CRUD 接口（PM 仅可见所属产品线功能）
│       ├── conflicts.ts       # 冲突工单管理接口（PM 仅可见所属产品线冲突）
│       └── users.ts           # 用户管理接口（仅 Admin 可访问）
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
 status (active/     assignedAt                     version (乐观锁)
   disabled)                                        isProcessing
 lastLoginAt                                        deletedAt (软删除)
 createdAt
 updatedAt
                              │
                    ┌─────────┼─────────┐
                    ▼         ▼         ▼
                Document   Feature  ConflictOrder
                 id          id         id
                 fileName    name       docId (FK)
                 status      parentId   status
                 parsedContent type     items[]
                 summary     status
                 aiTasks[]   histories[]

AiTask (记录每步 Kimi 调用)
 id / docId / type (parse/compare/merge/extract)
 status / result / error / startedAt / finishedAt
```

### 角色权限矩阵

| 功能模块 | 管理员（Admin） | 产品经理（PM） |
|---------|----------------|---------------|
| 仪表盘 | 查看所有产品线汇总数据 | 仅查看所属产品线汇总数据 |
| 产品线管理 | 查看/操作所有产品线 | 仅查看/操作所属产品线 |
| 全量功能库 | 查看/操作所有产品线功能树 | 仅查看/操作所属产品线功能树 |
| 迭代管理 | 查看/操作所有产品线文档 | 仅查看/操作所属产品线文档 |
| 冲突检测 | 查看/操作所有产品线冲突工单 | 仅查看/操作所属产品线冲突工单 |
| 用户管理 | 完整的用户 CRUD 权限 | **不可见、不可访问** |

### 数据权限过滤规则

```
请求进入 → Auth 中间件（JWT 校验）→ Role 中间件（角色判断）
                                         │
                              ┌──────────┴──────────┐
                              │ role = admin        │ role = pm
                              ▼                     ▼
                        返回所有数据          查询 UserProductLine
                        不做产品线过滤        获取用户所属 productLineIds
                                              按 productLineIds 过滤数据
```

### 文档状态流转

```
上传文件
    │
    ▼
[processing] ──→ Kimi Step1(解析) ──→ Step2(比对)
                                          │
                          ┌───────────────┴───────────────┐
                          │ 有冲突                         │ 无冲突
                          ▼                               ▼
                    [conflict]                      Step3(合并) → Step4(提取)
                    等待人工审核                           │
                          │                               ▼
                    全部条目确认                       [success]
                          │
                          ▼
                    触发 Step3b → Step4
                          │
                          ▼
                      [success]

处理任何步骤异常 → [failed] → 可手动重试
```

---

## 4. Kimi K2.5 分步调用流程

> **核心设计原则**：每次 Kimi 调用只做一件事，JSON 格式输出，低温（temperature=0.1），失败记录到 `ai_tasks` 表便于排查。

```
┌─────────────────────────────────────────────────────────┐
│                     文档 AI 处理流程                      │
└─────────────────────────────────────────────────────────┘

┌─── Step 1: 文档解析 ────────────────────────────────────┐
│ 输入: 从 docx/pdf 提取的原始文本                          │
│ Prompt 任务: 规整文本结构，提取摘要和章节标题             │
│ 输出: { content, summary, sections[] }                  │
│ 超时建议: 60s   最大输入: 60,000 字符                    │
└─────────────────────────────────────────────────────────┘
                          │
                          ▼
┌─── Step 2: 版本比对与冲突检测 ──────────────────────────┐
│ 输入: 基线版本 + 目标版本（各限30,000字符）               │
│ Prompt 任务: 逐章节对比，区分冲突 vs 差异                 │
│ 输出: { hasConflict, conflicts[], differences[] }       │
│ 超时建议: 90s                                            │
└─────────────────────────────────────────────────────────┘
                          │
              ┌───────────┴──────────────┐
              │ hasConflict=false        │ hasConflict=true
              ▼                         ▼
┌─── Step 3a: 自动合并 ───┐   ┌── 创建冲突工单 ──────────┐
│ 输入: 基线 + differences │   │ 写入 conflict_orders +    │
│ 输出: { mergedContent }  │   │ conflict_items，等待人工  │
│ 超时建议: 90s            │   │ 审核（Step 3b 在冲突解决  │
└────────────┬────────────┘   │ 后触发）                  │
             │                └──────────────────────────┘
             ▼
┌─── Step 4: 功能库变更提取 ──────────────────────────────┐
│ 输入: mergedContent + 当前功能树摘要                      │
│ Prompt 任务: 对比文档内容与现有功能树，提取增/改/删       │
│ 输出: { changes[{ path, type, name, description }] }   │
│ 超时建议: 60s   最大输入: 50,000 字符                    │
└─────────────────────────────────────────────────────────┘

Step 3b（冲突解决后）:
  输入: 基线 + resolutions[] + differences[]
  输出: { mergedContent }
  然后继续执行 Step 4
```

---

## 5. 异步任务队列

**技术**: BullMQ + Redis

| 配置项 | 值 |
|--------|-----|
| 队列名 | `document-processing` |
| 最大并发 | 5 |
| 最大重试 | 3次（指数退避，初始5秒） |
| Job 超时 | 5分钟 |
| 每秒限速 | 10个任务 |

**同产品线并发控制**:
- `ProductLine.isProcessing = true` 锁定产品线
- 上传接口检查该字段，处理中返回 409
- 任务完成/失败均释放锁（`isProcessing = false`）

---

## 6. API 接口文档

### 公共约定

**Base URL**: `http://localhost:3000/api`

**认证**: 除登录接口外，所有接口需携带 JWT Token：
```
Authorization: Bearer <token>
```

**JWT Payload 结构**:
```json
{
  "userId": "uuid",
  "role": "admin | pm",
  "productLineIds": ["uuid1", "uuid2"],
  "iat": 1710000000,
  "exp": 1710086400
}
```

**权限标注说明**:

| 标注 | 含义 |
|------|------|
| 🔓Public | 无需登录即可访问 |
| 🔒Login | 登录即可访问（Admin 和 PM 均可） |
| 🔒Admin | 仅管理员可访问，PM 调用返回 403 |
| 🔒PM+Admin | 登录用户可访问，PM 数据按所属产品线过滤 |

**数据过滤规则**: 标注为 `🔒PM+Admin` 的接口，Admin 返回全量数据，PM 自动按所属产品线过滤（无需前端传递过滤参数，后端从 JWT 中提取 `productLineIds` 进行过滤）。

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

> 负责用户登录鉴权和个人账号设置，不涉及用户管理（用户管理见 [6.7 用户管理模块](#67-用户管理模块)）。

#### POST `/auth/login` — 用户登录 🔓Public

**Request Body**:
```json
{
  "username": "pm_demo",
  "password": "Pm@123456"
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
      "status": "active",
      "productLineIds": ["uuid1", "uuid2"]
    }
  }
}
```

**错误 401** — 账号或密码错误:
```json
{
  "success": false,
  "error": "用户名或密码错误",
  "code": "UNAUTHORIZED"
}
```

**错误 403** — 账号已禁用:
```json
{
  "success": false,
  "error": "账号已被禁用，请联系管理员",
  "code": "ACCOUNT_DISABLED"
}
```

---

#### GET `/auth/me` — 获取当前登录用户信息 🔒Login

> 前端登录后调用此接口获取最新用户信息（含所属产品线详情）

**Response 200**:
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "username": "pm_demo",
    "role": "pm",
    "status": "active",
    "lastLoginAt": "2026-03-06T10:00:00Z",
    "createdAt": "2026-03-01T00:00:00Z",
    "productLines": [
      {
        "productLineId": "uuid1",
        "productLineName": "用户中心"
      },
      {
        "productLineId": "uuid2",
        "productLineName": "支付中心"
      }
    ]
  }
}
```

---

#### PUT `/auth/password` — 修改当前用户密码 🔒Login

**Request Body**:
```json
{
  "oldPassword": "旧密码",
  "newPassword": "新密码(>=8位，需含大小写字母和数字)"
}
```

**Response 200**:
```json
{
  "success": true,
  "message": "密码修改成功，请重新登录"
}
```

**错误 400** — 旧密码错误:
```json
{
  "success": false,
  "error": "原密码不正确",
  "code": "VALIDATION_ERROR"
}
```

---

### 6.2 仪表盘模块

> 所有仪表盘接口均为 `🔒PM+Admin`：Admin 返回全局汇总数据，PM 仅返回所属产品线范围内的汇总数据。

#### GET `/dashboard/stats` — 获取统计卡片数据 🔒PM+Admin

> **权限过滤**: Admin 统计所有产品线数据；PM 仅统计所属产品线数据。

**Response 200**:
```json
{
  "success": true,
  "data": {
    "productLineCount": 5,
    "documentCount": 38,
    "featureNodeCount": 256,
    "pendingConflictCount": 3
  }
}
```

---

#### GET `/dashboard/recent-documents` — 最近上传文档（最多5条） 🔒PM+Admin

> **权限过滤**: Admin 返回所有产品线最近文档；PM 仅返回所属产品线文档。

**Response 200**:
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "fileName": "需求文档_v2.docx",
      "projectName": "登录流程优化",
      "jiraNumbers": ["PLM-123"],
      "status": "processing",
      "productLineId": "uuid",
      "productLineName": "用户中心",
      "updatedAt": "2026-03-06T10:00:00Z"
    }
  ]
}
```

**status 枚举**: `processing` | `conflict` | `success` | `failed`

---

#### GET `/dashboard/pending-conflicts` — 待处理冲突工单列表 🔒PM+Admin

> **权限过滤**: Admin 返回所有产品线待处理冲突；PM 仅返回所属产品线冲突工单。

**Response 200**:
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "docId": "uuid",
      "fileName": "需求文档_v2.docx",
      "productLineName": "用户中心",
      "unresolvedCount": 3,
      "firstConflictDesc": "登录失败次数限制规则与旧版本冲突"
    }
  ]
}
```

---

### 6.3 产品线模块

> Admin 可查看和操作所有产品线；PM 仅可查看和操作所属产品线。

#### GET `/product-lines` — 获取产品线列表 🔒PM+Admin

> **权限过滤**: Admin 返回所有产品线；PM 仅返回所属产品线列表。

**Query Params**:
| 参数 | 类型 | 说明 |
|------|------|------|
| q | string | 按名称或负责人搜索（可选）|

**Response 200**:
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "name": "用户中心",
      "owners": ["张三", "李四"],
      "description": "负责用户账号、权限管理...",
      "isProcessing": false,
      "version": 7,
      "documentCount": 12,
      "featureCount": 85,
      "createdAt": "2026-01-01T00:00:00Z",
      "updatedAt": "2026-03-06T10:00:00Z"
    }
  ]
}
```

---

#### GET `/product-lines/:id` — 获取单个产品线详情 🔒PM+Admin

> **权限校验**: PM 仅可访问所属产品线，访问非所属产品线返回 403。

**Response 200**: 包含 `currentMergedContent`（富文本 HTML）字段

---

#### POST `/product-lines` — 新建产品线 🔒PM+Admin

> Admin 和 PM 均可创建产品线。新建后，PM 需由 Admin 分配该产品线权限才可操作。

**Request Body**:
```json
{
  "name": "支付中心",
  "owners": ["王五"],
  "description": "负责支付流程..."
}
```

**Response 201**: 返回创建的产品线数据

---

#### PUT `/product-lines/:id` — 编辑产品线 🔒PM+Admin

> **权限校验**: PM 仅可编辑所属产品线。

**Request Body** (字段均可选):
```json
{
  "name": "支付中心 2.0",
  "owners": ["王五", "赵六"],
  "description": "更新描述..."
}
```

---

#### PUT `/product-lines/:id/merged-content` — 人工编辑合并文档 🔒PM+Admin

> 不触发 AI 重新分析，仅更新 `currentMergedContent`。PM 仅可编辑所属产品线。

**Request Body**:
```json
{
  "content": "<h1>产品需求</h1><p>...</p>"
}
```

---

#### DELETE `/product-lines/:id` — 软删除产品线 🔒Admin

> 仅 Admin 可删除产品线。二次确认应在前端完成；后端执行软删除（设置 `deletedAt`）。

---

### 6.4 迭代文档模块

> Admin 可查看所有产品线文档；PM 仅可查看和操作所属产品线文档。

#### GET `/documents` — 获取文档列表 🔒PM+Admin

> **权限过滤**: Admin 可查看所有文档；PM 自动过滤仅返回所属产品线文档。若 PM 传入非所属产品线的 `productLineId`，返回空列表。

**Query Params**:
| 参数 | 类型 | 说明 |
|------|------|------|
| productLineId | uuid | 按产品线过滤（可选）|
| page | number | 页码，默认1 |
| pageSize | number | 每页数量，默认20 |

**Response 200**:
```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "uuid",
        "productLineId": "uuid",
        "productLineName": "用户中心",
        "projectName": "登录流程优化",
        "jiraNumbers": ["PLM-123", "PLM-124"],
        "fileName": "需求文档_v2.docx",
        "fileUrl": "https://oss.example.com/docs/...",
        "fileType": "docx",
        "status": "success",
        "summary": "本次迭代优化了登录失败重试机制，新增短信验证码登录...",
        "errorMessage": null,
        "retryCount": 0,
        "createdAt": "2026-03-06T10:00:00Z",
        "updatedAt": "2026-03-06T10:05:00Z"
      }
    ],
    "total": 38,
    "page": 1,
    "pageSize": 20
  }
}
```

---

#### GET `/documents/:id` — 获取文档详情 🔒PM+Admin

> **权限校验**: PM 仅可查看所属产品线文档，访问非所属产品线文档返回 403。

**Response 200**: 含 `parsedContent`（AI 解析内容）和 `aiTasks`（各步 AI 调用记录）

---

#### POST `/documents` — 上传需求文档 📎Multipart 🔒PM+Admin

> **权限校验**: PM 仅可向所属产品线上传文档，向非所属产品线上传返回 403。

**Content-Type**: `multipart/form-data`

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| file | File | ✅ | .docx 或 .pdf，最大 50MB |
| productLineId | string | ✅ | 目标产品线 UUID |
| projectName | string | ✅ | 项目名称 |
| jiraNumbers | string | ❌ | JSON 数组字符串，如 `["PLM-123"]` |

**Response 201**:
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "status": "processing",
    "message": "文档上传成功，AI 处理已开始，请稍后查看结果"
  }
}
```

**错误 409** — 产品线正在处理时:
```json
{
  "success": false,
  "error": "该产品线当前有文档正在处理中，请稍后再试",
  "code": "PRODUCT_LINE_BUSY"
}
```

---

#### PUT `/documents/:id/retry` — 重试处理失败的文档 📎Multipart（可选） 🔒PM+Admin

> 仅 `status=failed` 的文档可调用。PM 仅可重试所属产品线文档。可选择重新上传文件，也可沿用原文件（不传 file 字段）。

---

#### DELETE `/documents/:id` — 删除文档 🔒PM+Admin

> `status=processing` 时不可删除。PM 仅可删除所属产品线文档。

---

### 6.5 全量功能库模块

> Admin 可操作所有产品线功能树；PM 仅可操作所属产品线功能树。

#### GET `/features` — 获取功能树（树形结构） 🔒PM+Admin

> **权限校验**: PM 仅可查询所属产品线的功能树，传入非所属 `productLineId` 返回 403。

**Query Params**:
| 参数 | 类型 | 说明 |
|------|------|------|
| productLineId | uuid | ✅ 必填 |
| search | string | 按功能名称搜索（可选）|

**Response 200**:
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "parentId": null,
      "name": "用户管理",
      "description": "负责用户账号相关功能",
      "type": "module",
      "status": "unchanged",
      "order": 0,
      "children": [
        {
          "id": "uuid",
          "parentId": "uuid",
          "name": "账号注册",
          "description": "支持手机号注册...",
          "type": "feature",
          "status": "modified",
          "order": 0,
          "children": [],
          "histories": [
            {
              "id": "uuid",
              "docId": "uuid",
              "docName": "需求文档_v2.docx",
              "type": "modified",
              "description": "新增支持邮箱注册",
              "date": "2026-03-06T10:00:00Z"
            }
          ]
        }
      ],
      "histories": []
    }
  ]
}
```

**type 枚举**: `module` | `feature`
**status 枚举**: `added` | `modified` | `deleted` | `unchanged`

---

#### GET `/features/:id/history` — 获取功能节点版本变更历史 🔒PM+Admin

> **权限校验**: PM 仅可查看所属产品线功能节点的历史。

---

#### POST `/features` — 手动新增功能节点 🔒PM+Admin

> **权限校验**: PM 仅可向所属产品线添加功能节点。

**Request Body**:
```json
{
  "productLineId": "uuid",
  "parentId": "uuid",
  "name": "短信验证码登录",
  "description": "用户可通过手机短信验证码登录系统",
  "type": "feature"
}
```

---

#### PUT `/features/:id` — 手动编辑功能节点 🔒PM+Admin

> **权限校验**: PM 仅可编辑所属产品线的功能节点。

**Request Body**:
```json
{
  "name": "短信/邮箱验证码登录",
  "description": "用户可通过短信或邮箱验证码登录系统"
}
```

---

#### DELETE `/features/:id` — 手动删除功能节点 🔒PM+Admin

> **权限校验**: PM 仅可删除所属产品线的功能节点。含子节点的父级删除：软删除所有子孙，并在父节点写入删除记录。

---

### 6.6 冲突检测模块

> Admin 可查看所有产品线冲突工单；PM 仅可查看和处理所属产品线冲突工单。

#### GET `/conflicts` — 获取冲突工单列表 🔒PM+Admin

> **权限过滤**: Admin 返回所有冲突工单；PM 自动过滤仅返回所属产品线冲突工单。

**Query Params**:
| 参数 | 类型 | 说明 |
|------|------|------|
| productLineId | uuid | 按产品线过滤（可选）|
| status | string | `pending` \| `resolved`（可选）|

**Response 200**:
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "docId": "uuid",
      "productLineId": "uuid",
      "productLineName": "用户中心",
      "fileName": "需求文档_v2.docx",
      "projectName": "登录流程优化",
      "status": "pending",
      "totalCount": 3,
      "resolvedCount": 1,
      "unresolvedCount": 2,
      "firstConflictDesc": "登录失败次数限制规则与旧版本冲突",
      "createdAt": "2026-03-06T10:00:00Z",
      "resolvedAt": null
    }
  ]
}
```

---

#### GET `/conflicts/:id` — 获取冲突工单详情 🔒PM+Admin

> **权限校验**: PM 仅可查看所属产品线的冲突工单详情，访问非所属返回 403。

**Response 200**:
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "docId": "uuid",
    "productLineName": "用户中心",
    "fileName": "需求文档_v2.docx",
    "projectName": "登录流程优化",
    "status": "pending",
    "items": [
      {
        "id": "uuid",
        "description": "登录失败次数限制规则与旧版本冲突",
        "originalText": "旧版本：连续失败5次锁定账号30分钟",
        "targetText": "新版本：连续失败3次发送验证码，10次锁定账号",
        "resolved": false,
        "resolutionText": null
      },
      {
        "id": "uuid",
        "description": "密码找回流程步骤不一致",
        "originalText": "旧版本：手机号验证 → 重置密码",
        "targetText": "新版本：手机号验证 → 邮箱二次验证 → 重置密码",
        "resolved": true,
        "resolutionText": "采用新版本流程，增加邮箱验证步骤提高安全性"
      }
    ],
    "createdAt": "2026-03-06T10:00:00Z",
    "resolvedAt": null
  }
}
```

---

#### PUT `/conflicts/:id/items/:itemId/resolve` — 确认解决单条冲突 🔒PM+Admin

> **权限校验**: PM 仅可操作所属产品线的冲突工单。

**Request Body**:
```json
{
  "resolutionText": "采用新版本规则：连续失败3次发送验证码，10次锁定账号，以提升安全性同时兼顾用户体验"
}
```

**Response 200**:
```json
{
  "success": true,
  "message": "已解决，剩余 1 条",
  "data": {
    "remainingCount": 1
  }
}
```

**当最后一条冲突解决时**:
```json
{
  "success": true,
  "message": "全部冲突已解决，正在生成新版本...",
  "data": {
    "remainingCount": 0
  }
}
```
> 此时后端异步触发 Step 3b + Step 4，通过 WebSocket 推送最终完成状态

---

### 6.7 用户管理模块

> **整体权限**: 本模块所有接口仅 Admin 可访问，PM 调用任何接口均返回 403。前端对 PM 角色隐藏用户管理导航入口。

---

#### GET `/users` — 获取用户列表 🔒Admin

**Query Params**:
| 参数 | 类型 | 说明 |
|------|------|------|
| q | string | 按用户名搜索（可选，模糊匹配）|
| role | string | 按角色过滤：`admin` \| `pm`（可选）|
| status | string | 按状态过滤：`active` \| `disabled`（可选）|
| page | number | 页码，默认1 |
| pageSize | number | 每页数量，默认20 |

**Response 200**:
```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "uuid",
        "username": "pm_demo",
        "role": "pm",
        "status": "active",
        "lastLoginAt": "2026-03-06T10:00:00Z",
        "createdAt": "2026-03-01T00:00:00Z",
        "updatedAt": "2026-03-06T10:00:00Z",
        "productLines": [
          {
            "productLineId": "uuid1",
            "productLineName": "用户中心",
            "assignedAt": "2026-03-01T00:00:00Z"
          }
        ]
      }
    ],
    "total": 15,
    "page": 1,
    "pageSize": 20
  }
}
```

---

#### GET `/users/:id` — 获取单个用户详情 🔒Admin

**Response 200**:
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "username": "pm_demo",
    "role": "pm",
    "status": "active",
    "lastLoginAt": "2026-03-06T10:00:00Z",
    "createdAt": "2026-03-01T00:00:00Z",
    "updatedAt": "2026-03-06T10:00:00Z",
    "productLines": [
      {
        "productLineId": "uuid1",
        "productLineName": "用户中心",
        "assignedAt": "2026-03-01T00:00:00Z"
      },
      {
        "productLineId": "uuid2",
        "productLineName": "支付中心",
        "assignedAt": "2026-03-02T00:00:00Z"
      }
    ]
  }
}
```

---

#### POST `/users` — 创建用户 🔒Admin

**Request Body**:
```json
{
  "username": "pm_001",
  "password": "Secure@123",
  "role": "pm",
  "productLineIds": ["uuid1", "uuid2"]
}
```

| 字段 | 类型 | 必填 | 校验规则 |
|------|------|------|---------|
| username | string | ✅ | 3~30位，仅字母数字下划线，不可重复 |
| password | string | ✅ | >=8位，需含大小写字母和数字 |
| role | string | ✅ | `admin` \| `pm` |
| productLineIds | string[] | ❌ | role=pm 时建议填写；role=admin 时忽略此字段 |

**Response 201**:
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "username": "pm_001",
    "role": "pm",
    "status": "active",
    "createdAt": "2026-03-12T10:00:00Z",
    "productLines": [
      {
        "productLineId": "uuid1",
        "productLineName": "用户中心"
      }
    ]
  }
}
```

**错误 409** — 用户名已存在:
```json
{
  "success": false,
  "error": "用户名 pm_001 已存在",
  "code": "CONFLICT"
}
```

---

#### PUT `/users/:id` — 编辑用户信息 🔒Admin

> 可修改用户名和角色。如果角色从 pm 改为 admin，自动清除产品线关联；如果从 admin 改为 pm，需同时传入 `productLineIds`。

**Request Body** (字段均可选):
```json
{
  "username": "pm_001_new",
  "role": "pm"
}
```

**Response 200**: 返回更新后的用户信息（不含密码）

**错误 400** — 不可修改自己的角色:
```json
{
  "success": false,
  "error": "不能修改自己的角色",
  "code": "VALIDATION_ERROR"
}
```

---

#### PUT `/users/:id/product-lines` — 修改用户产品线权限 🔒Admin

> 全量替换：传入的 `productLineIds` 将覆盖该用户现有的所有产品线关联。仅对 role=pm 的用户有效，对 Admin 用户调用返回 400。

**Request Body**:
```json
{
  "productLineIds": ["uuid1", "uuid2", "uuid3"]
}
```

**Response 200**:
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "username": "pm_001",
    "productLines": [
      {
        "productLineId": "uuid1",
        "productLineName": "用户中心",
        "assignedAt": "2026-03-12T10:00:00Z"
      },
      {
        "productLineId": "uuid2",
        "productLineName": "支付中心",
        "assignedAt": "2026-03-12T10:00:00Z"
      },
      {
        "productLineId": "uuid3",
        "productLineName": "内容平台",
        "assignedAt": "2026-03-12T10:00:00Z"
      }
    ]
  }
}
```

**错误 400** — 对 Admin 用户操作:
```json
{
  "success": false,
  "error": "管理员角色无需分配产品线权限",
  "code": "VALIDATION_ERROR"
}
```

---

#### PUT `/users/:id/reset-password` — 重置用户密码 🔒Admin

> Admin 重置指定用户密码（无需输入原密码）。重置后通知用户使用新密码登录。

**Request Body**:
```json
{
  "newPassword": "NewSecure@456"
}
```

**Response 200**:
```json
{
  "success": true,
  "message": "密码已重置"
}
```

---

#### PUT `/users/:id/status` — 启用/禁用用户 🔒Admin

> 禁用用户后，该用户的 JWT Token 立即失效（后端通过 Redis 黑名单实现），已登录的会话将被强制登出。不可禁用自己的账号。

**Request Body**:
```json
{
  "status": "disabled"
}
```

**status 枚举**: `active` | `disabled`

**Response 200**:
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "username": "pm_001",
    "status": "disabled"
  }
}
```

**错误 400** — 不可禁用自己:
```json
{
  "success": false,
  "error": "不能禁用自己的账号",
  "code": "VALIDATION_ERROR"
}
```

---

#### DELETE `/users/:id` — 删除用户 🔒Admin

> 硬删除用户及其所有产品线关联记录。不可删除自己的账号。删除后该用户的 JWT Token 立即失效。

**Response 200**:
```json
{
  "success": true,
  "message": "用户已删除"
}
```

**错误 400** — 不可删除自己:
```json
{
  "success": false,
  "error": "不能删除自己的账号",
  "code": "VALIDATION_ERROR"
}
```

---

## 7. WebSocket 事件

**连接**: `ws://localhost:3000`（Socket.IO 协议）

### 客户端发送事件

| 事件名 | 参数 | 说明 |
|--------|------|------|
| `subscribe:productLine` | `productLineId: string` | 订阅产品线的文档状态更新 |
| `unsubscribe:productLine` | `productLineId: string` | 取消订阅 |

### 服务端推送事件

#### `documentStatusUpdate` — 文档状态变更

```typescript
{
  docId: string
  status: 'processing' | 'conflict' | 'success' | 'failed'
  // 冲突工单完成时额外携带：
  conflictId?: string
  conflictStatus?: 'resolved'
}
```

**前端使用示例**:
```typescript
const socket = io('http://localhost:3000')

// 登录后订阅有权限的产品线
socket.emit('subscribe:productLine', productLineId)

// 监听文档状态变更
socket.on('documentStatusUpdate', ({ docId, status }) => {
  // 更新文档列表中对应文档的状态
  updateDocumentStatus(docId, status)
})
```

---

## 8. 错误码说明

| HTTP 状态码 | code | 说明 |
|-------------|------|------|
| 400 | `VALIDATION_ERROR` | 请求参数校验失败 |
| 401 | `UNAUTHORIZED` | 未登录或 Token 失效 |
| 403 | `FORBIDDEN` | 无权限访问此资源（如 PM 访问非所属产品线数据）|
| 403 | `ADMIN_ONLY` | 仅管理员可执行此操作（如 PM 访问用户管理模块）|
| 403 | `ACCOUNT_DISABLED` | 账号已被禁用 |
| 404 | `NOT_FOUND` | 资源不存在 |
| 409 | `CONFLICT` | 数据冲突（如产品线名称重复、用户名重复）|
| 409 | `PRODUCT_LINE_BUSY` | 产品线正在处理文档 |
| 500 | `INTERNAL_ERROR` | 服务器内部错误 |

---

## 9. 环境配置与启动

### 前置依赖

- Node.js >= 18
- PostgreSQL >= 14
- Redis >= 6

### 快速启动

```bash
# 1. 安装依赖
npm install

# 2. 复制环境变量
cp .env.example .env
# 编辑 .env，填写 DATABASE_URL、REDIS_URL、KIMI_API_KEY 等

# 3. 数据库迁移
npx prisma migrate dev --name init

# 4. 初始化种子数据
npm run db:seed

# 5. 启动开发服务
npm run dev
```

### Docker Compose 快速环境

```yaml
version: '3.8'
services:
  postgres:
    image: postgres:16
    environment:
      POSTGRES_DB: product_line_mgmt
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: password
    ports:
      - "5432:5432"

  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"
```

```bash
docker compose up -d
```

### Kimi K2.5 API Key 获取

1. 访问 https://platform.moonshot.ai
2. 注册账号并充值（Tier 1 最低 ¥10）
3. 创建 API Key，填入 `.env` 的 `KIMI_API_KEY`

---

*文档生成时间：2026-03-12 | 对应 PRD v4.0 | 本版本新增用户管理模块及角色权限体系*
