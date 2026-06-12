# PM-Platform-AI 项目结构索引

> 说明：本文档用于项目移交、快速定位代码与了解各文件职责。为避免噪音，未展开 `node_modules`、`dist`、`.venv` 等依赖产物目录；重点记录源码、配置、脚本、文档与静态资源。

## 索引维护约定

- **新增**源码/配置/文档文件时：在本索引对应章节**追加**条目（路径层级 + 文件名 + 简要职责）。
- **删除**文件时：**勿整行删除**原索引条目；在原条目上追加备注（例如「已删除，YYYY-MM-DD」），或在下方「索引维护记录」中注明原路径与删除说明。
- 详细流程见仓库规则：`.cursor/rules/text-and-index-maintenance.mdc`。

### 索引维护记录

（可按日期追加删除说明；若条目仍在文中保留删除备注，此处可仅记概要。）

- 2026-05-11：更新 `API_DOCS_v1.2.md`（版本见文件头，与 `src/index.ts` 路由及文档工作台等能力对齐）；`API_DOCS.md` 增加指向完整版的说明；本文件「项目总览」补充 `API_DOCS_v1.2.md` 条目说明。
- 2026-05-11（增补）：`API_DOCS_v1.2.md` 增加「§0 全局约定」、扩充 §8 错误与 `code`、§7 WebSocket 鉴权现状说明；文末版本信息与 v1.3 对齐。
- 2026-05-13：`Feture_spec.md` 重命名为 `Feature_spec.md`，需求说明结构规范化。

## 1. 项目总览
- `.cursor/rules/text-and-index-maintenance.mdc`：Cursor 规则；约定用户可见文案修改前先全量检索并确认替换范围，任务收尾时按「索引维护约定」同步更新本文件。
- `package.json`：后端主包定义，包含启动、构建、数据库与种子脚本。
- `frontend/package.json`：前端子应用定义，包含 Vite 构建、预览与 lint。
- `tsconfig.json`：后端 TypeScript 编译配置。
- `frontend/tsconfig*.json`：前端 TypeScript 与 Vite 相关编译配置。
- `.env.example`：环境变量示例。
- `.env`：本地环境变量文件，通常不应提交真实密钥。
- `docker-compose.dev.yml`：本地联调用 Docker 编排文件。
- `API_DOCS.md`：接口文档基线（v1.1）；**完整与最新内容见** `API_DOCS_v1.2.md`（文件头版本号随代码更新）。
- `API_DOCS_v1.2.md`：完整 API、路由、工作台与 WebSocket 说明（与 `src/index.ts` 路由挂载对齐维护）。
- `测试用例.md`：测试用例集合。
- `测试报告.md`：测试结果记录。
- `真实文档测试报告.md`：真实文档场景测试记录。

## 2. 后端源码 `src/`

### 2.1 入口与启动
- `src/index.ts`：服务入口，负责 Express、路由、WebSocket、静态资源、限流和服务启动。

### 2.2 路由层 `src/routes/`
- `src/routes/auth.ts`：登录、用户身份、权限相关接口。
- `src/routes/users.ts`：用户管理接口，主要供管理员使用。
- `src/routes/productLines.ts`：产品线创建、编辑、查询、基线内容和成员管理。
- `src/routes/documents.ts`：文档上传、列表、详情、下载、删除、预处理、AI 启动与工作台分步接口。
- `src/routes/features.ts`：功能点维护、查询与编辑。
- `src/routes/conflicts.ts`：冲突工单、冲突项与处理相关接口。
- `src/routes/aiTasks.ts`：AI 任务状态查询、步骤重试与恢复。
- `src/routes/qa.ts`：知识问答接口。
- `src/routes/chatSessions.ts`：问答会话、消息上下文管理。
- `src/routes/dashboard.ts`：首页仪表盘统计接口。
- `src/routes/platformSettings.ts`：基础配置相关 API（提示词、模型参数等）。
- `src/routes/llmPromptDebugLogs.ts`：LLM 提示词日志查看与查询接口。
- `src/routes/cursorSdkTest.ts`：Cursor SDK 调试/测试接口。
- `src/routes/featureLibraryAi.ts`：功能库 AI 处理相关接口。

### 2.3 作业与任务 `src/jobs/`
- `src/jobs/documentProcessor.ts`：文档 AI 流水线核心实现，包含队列、Step1/2/4/5、任务状态推送与重试逻辑。

### 2.4 服务层 `src/services/`
- `src/services/featureLibraryAi.service.ts`：功能库 AI 相关能力封装。
- `src/services/llmSessionAdapter.service.ts`：LLM 会话适配层，统一模型调用上下文。
- `src/services/sessionEngine.service.ts`：会话引擎与消息拼接逻辑。
- `src/services/promptTemplates.service.ts`：Prompt 模板管理。
- `src/services/platformSettings.service.ts`：平台参数读取、缓存与写回。
- `src/services/llmPromptDebugLog.service.ts`：LLM 提示词日志服务。
- `src/services/kimi.service.ts`：Kimi/模型调用封装，包含解析、比对、Step4a 候选提取、Step4b 全局归并、文件相关方法。
- `src/services/cursorSdkTest.service.ts`：Cursor SDK 测试逻辑。
- `src/services/knowledge.service.ts`：知识抽取、知识快照、差异输入生成等逻辑。
- `src/services/documentPreprocess.service.ts`：上传文档预处理，负责 Markdown 转换与图片提取保存。
- `src/services/html-to-markdown.d.ts`：第三方 Markdown 转换库类型声明补丁。

### 2.5 工具层 `src/utils/`
- `src/utils/prisma.ts`：Prisma Client 单例。
- `src/utils/neo4j.ts`：Neo4j 连接、图谱写入、清理等工具。
- `src/utils/documentParser.ts`：文档解析、切块、HTML/富文本重建等工具。
- `src/utils/logger.ts`：统一日志工具。
- `src/utils/wsEvents.ts`：WebSocket 事件封装或常量。
- `src/utils/errors.ts`：应用错误类型与错误处理工具；未处理异常会返回原始错误原因，避免只暴露笼统错误文案。
- `src/utils/documentParser.ts.bak2`：文档解析脚本备份文件，通常是历史保留。

### 2.6 中间件与类型
- `src/middleware/auth.ts`：认证、管理员权限、产品线权限校验。
- `src/types/index.ts`：业务类型、请求扩展类型、解析结果类型等。

## 3. 数据库与模型 `prisma/`
- `prisma/schema.prisma`：数据库模型、枚举、关系与映射定义。
- `prisma/migrations/`：数据库迁移历史目录。
- `prisma/migrations/20260517003000_add_app_product_line_platforms/migration.sql`：新增产品线涉及平台枚举值（云租APP、链信APP）的数据库迁移。
- `prisma/seed.ts`：初始化种子脚本。

## 4. 后端辅助脚本 `backend/`
- `backend/check_db.js`：数据库检查脚本。
- `backend/check_doc.js`：文档状态/内容检查脚本。
- `backend/check_err.js`：错误排查脚本。
- `backend/check_task.js`：任务状态检查脚本。
- `backend/check_chunks.js`：文档切片检查脚本。
- `backend/check_features.js`：功能点检查脚本。
- `backend/clear_db.js`：清空数据库脚本。
- `backend/clear_neo4j.js`：清空 Neo4j 图谱脚本。
- `backend/fix_doc.js`：文档修复脚本。
- `backend/fix_doc.ts`：文档修复脚本 TypeScript 版本。
- `backend/trigger_retry.js`：触发重试脚本。

## 5. 前端应用 `frontend/`

### 5.1 入口与基础配置
- `frontend/src/main.tsx`：React 入口。
- `frontend/src/App.tsx`：路由入口与页面挂载。
- `frontend/src/utils/errorMessage.ts`：前端统一错误信息提取工具，优先展示后端 `message`、`error`、`rawError` 或原始异常。
- `frontend/index.html`：Vite HTML 入口。
- `frontend/vite.config.ts`：Vite 配置。
- `frontend/eslint.config.js`：前端 lint 配置。
- `frontend/tsconfig.json`、`frontend/tsconfig.app.json`、`frontend/tsconfig.node.json`：前端编译配置。
- `frontend/package.json`：前端依赖与脚本。

### 5.2 页面 `frontend/src/pages/`
- `frontend/src/pages/Login/`：登录页。
- `frontend/src/pages/Dashboard/`：首页看板。
- `frontend/src/pages/ProductLines/`：产品线管理（独立路由 `/product-lines` 重定向至基础配置页 `?tab=product-lines`；面板组件 `ProductLinesPanel.tsx` 亦嵌入该页 tab）。
- `frontend/src/pages/Features/`：功能点管理页。
- `frontend/src/pages/Iterations/`：迭代管理页，文档上传、预处理、Markdown 预览、AI 处理入口与 4a/4b 工作台。
- `frontend/src/pages/Conflicts/`：冲突处理页。
- `frontend/src/pages/Users/`：用户管理页。
- `frontend/src/pages/PlatformSettings/`：基础配置页。
- `frontend/src/pages/LlmPromptDebug/`：LLM 提示词日志页（路由 `/llm-prompt-debug`）。
- `frontend/src/pages/CursorSdkDebug/`：Cursor SDK 调试页。

### 5.3 公共组件 `frontend/src/components/`
- `frontend/src/components/Sidebar/`：左侧导航栏。
- `frontend/src/components/Modal/UploadDocumentModal.tsx`：上传文档弹窗。
- `frontend/src/components/Modal/ViewDocumentModal.tsx`：文档查看弹窗。
- `frontend/src/components/Modal/EditDocumentModal.tsx`：文档编辑弹窗。
- `frontend/src/components/Modal/DeleteDocumentModal.tsx`：删除确认弹窗。

### 5.4 静态资源 `frontend/src/assets/`
- `frontend/src/assets/login/`：登录页图标资源。
- `frontend/src/assets/dashboard/`：仪表盘图标资源。
- `frontend/src/assets/conflicts/`：冲突页图标资源。
- `frontend/src/assets/iterations/`：迭代管理页图标资源。
- `frontend/src/assets/modal/`：弹窗图标资源。

### 5.5 样式
- `frontend/src/index.css`：全局样式。
- `frontend/src/pages/**/index.module.scss`：页面级模块化样式。
- `frontend/src/components/**/**/*.module.scss`：组件级模块化样式。

### 5.6 前端其他文件
- `frontend/src/auth/axiosSession.ts`：Axios 全局响应拦截；401（非登录接口）时清理本地 token、toast 提示并跳转登录页，与 `App.tsx` 中路由内绑定的跳转逻辑配合。
- `frontend/public/favicon.svg`：站点图标。
- `frontend/public/icons.svg`：公共图标资源。
- `frontend/test-api.js`：前端联调接口测试脚本。
- `frontend/real-doc-test.cjs`：真实文档测试脚本。
- `frontend/README.md`：前端说明文档。

## 6. 工具与素材 `tools/`
- `tools/codex_app_server_demo/README.md`：Codex App Server Demo 说明。
- `tools/materials_to_markdown/materials_to_markdown.py`：素材转 Markdown 脚本。
- `tools/materials_to_markdown/reorganize_markdown.py`：Markdown 重组脚本。
- `tools/materials_to_markdown/fix_external_images.py`：外链图片修复脚本。
- `tools/materials_to_markdown/requirements.txt`：脚本依赖说明。
- `tools/materials_to_markdown/.venv/`：Python 虚拟环境，属于运行产物，不作为源码交付重点。

## 7. Figma 导出 `.figma/`
- `.figma/**/index.jsx`：设计稿导出的 React 结构文件。
- `.figma/**/index.module.scss`：设计稿导出的样式文件。
- `.figma/image/`：设计资源图片与 SVG 资产。
- 这一目录通常是 UI 设计稿落地参考，可用于还原或比对页面样式。

## 8. 文档与测试材料
- `docs/requirements-governance-roadmap.md`：历史需求文档治理澄清答复、云租 P0/P1 验收标准、混合真相源数据模型与 UI 建议、迭代导入脚本与平台产品化对齐说明。
- `Feature_spec.md`：基线生成与知识快照素材来源的产品功能说明（与当前实现行为对齐）。
- `API_DOCS.md`：接口说明与示例。
- `测试用例.md`：功能测试用例。
- `测试报告.md`：测试结果记录。
- `真实文档测试报告.md`：真实业务文档测试报告。
- `合同管理PRD.md`：业务需求文档示例。
- `中企云租服务平台-订单管理操作手册.md`：外部业务文档或手册样例。

## 9. 运行产物与临时文件
- `.DS_Store`、`frontend/.DS_Store`、`.figma/.DS_Store`：系统生成的目录元数据文件。
- `frontend/dist/`：前端构建产物目录，不建议纳入交付源文件说明。
- `node_modules/`、`frontend/node_modules/`：依赖安装目录，不属于源码结构说明重点。
- `tmp/`、`public/uploads/`：上传与临时文件目录，运行时可能生成资源。

## 10. 重点文件快速索引
- `src/index.ts`：后端启动入口。
- `src/routes/documents.ts`：文档全链路核心接口。
- `src/jobs/documentProcessor.ts`：AI 处理主流程。
- `src/services/documentPreprocess.service.ts`：预处理与 Markdown/图片输出。
- `prisma/schema.prisma`：数据模型总定义。
- `frontend/src/pages/Iterations/index.tsx`：迭代管理主页面。
- `frontend/src/components/Modal/UploadDocumentModal.tsx`：上传入口。
- `API_DOCS.md`：接口手册。

## 11. 技术架构补充说明

### 11.1 总体架构
本项目采用典型的前后端分离架构，并引入异步任务、知识图谱和 AI 调用层：
- **前端**：React + Vite + TypeScript，负责页面交互、表单、弹窗和状态展示。
- **后端**：Express + TypeScript，负责鉴权、业务接口、文件处理、AI 编排和 WebSocket 推送。
- **数据库**：PostgreSQL + Prisma，存储用户、产品线、文档、任务、知识库、冲突和平台配置。
- **消息与任务**：Bull / BullMQ + Redis，负责文档处理、重试和异步编排。
- **图谱能力**：Neo4j，负责产品线知识图谱与 ontology 关系维护。
- **模型能力**：Kimi / OpenAI / Cursor SDK 等外部 AI 能力封装在服务层。

### 11.2 核心业务链路
- **登录链路**：前端登录页 → `/api/auth/login` → JWT 返回 → 本地缓存 token → 访问其他接口。
- **产品线链路**：创建/编辑产品线 → 成员同步 → 权限校验 → 产品线页面展示。
- **文档链路**：上传原文 → 保存到 `public/uploads/` → 预处理生成 Markdown → 图片保存到 `public/uploads/document-assets/{documentId}/images/` → 用户确认后触发 AI 流水线。
- **AI 链路**：Step 1 解析 → Step 2 比对 → Step 4 功能/知识抽取 → Step 5 图谱写入 → 状态推送到前端。
- **问答链路**：用户提问 → 知识检索/会话拼接 → 模型生成答案 → 返回引用与降级信息。

### 11.3 数据设计原则
- **领域对象清晰**：用户、产品线、文档、功能点、冲突、任务、知识、平台参数分别建模。
- **状态可追踪**：文档、AI 任务、冲突工单等都保留状态字段和错误字段。
- **版本化与软删除**：产品线基线支持版本号；产品线等对象支持软删除。
- **可回溯**：AI 任务记录 result / error / resumeContext，便于重试和排障。
- **可扩展**：预处理结果、Markdown、资源路径、知识块等都尽量通过独立字段或关联表承载。

### 11.4 文档处理策略
- `docx`：优先保留结构语义，提取图片并转存静态目录。
- `pdf`：以文本提取为主，图片提取可作为后续增强点。
- `md`：直接读取并尽量改写本地图片引用。
- `html/htm`：转换为 Markdown 并保留图片可访问路径。
- 所有预处理结果都以 `preprocessedMarkdown` 作为后续 AI 处理输入优先级最高的数据源。

### 11.5 接口组织原则
- 认证接口独立。
- 用户、产品线、文档、功能点、冲突、问答、平台配置各自分路由。
- 文档相关接口既包含上传、预处理、下载等“资源操作”，也包含“AI 启动、步骤重试”等流程操作。
- 响应统一采用 `{ success, data }` 或 `{ success, error }` 风格。

### 11.6 前端组织原则
- 页面级目录与业务模块一一对应。
- 组件和页面样式使用模块化 SCSS。
- 弹窗、侧边栏、列表页、看板页分离。
- 迭代管理页是文档处理主入口，承担上传、预览和启动 AI 的关键交互。

### 11.7 部署与运行
- 后端运行前需要 `.env`、数据库连接和必要依赖服务就绪。
- 前端通过 Vite 启动开发服务器，并与后端 API 代理联通。
- 上传文件和预处理图片依赖本地静态目录可访问。
- 如启用 Redis/Neo4j/队列服务，需要保证启动顺序和连接参数正确。

### 11.8 维护注意事项
- `src/jobs/documentProcessor.ts` 是最敏感模块之一，改动会影响整条 AI 流水线。
- `src/routes/documents.ts` 涉及上传、预处理、AI 触发和下载，属于核心入口。
- `prisma/schema.prisma` 变更后要及时 `prisma generate` 并视情况执行迁移。
- `frontend/src/pages/Iterations/index.tsx` 是用户最直观感知文档流程变化的页面，改动前后需重点回归。
