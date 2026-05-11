# PM-Platform-AI 页面与功能树对齐手册

> 目的：沉淀“页面标准名称 + 路由 + 菜单 + 功能层级”，作为后续所有需求与实现的唯一对齐基准。
>
> 口径说明：
> - **页面标准名称**：以前端页面目录/组件导出名为准（`frontend/src/pages/<Page>/index.tsx`）。
> - **菜单**：以前端侧边栏配置为准（`frontend/src/components/Sidebar/index.tsx`）。
> - **路由**：以路由注册为准（`frontend/src/App.tsx`）。
>
> 备注：本文档由代码现状反推，后续新增页面/功能请同步更新。

---

## 1. 页面标准名称清单（Page Registry）

### 菜单页（Sidebar 可达）
| 菜单标签 | 页面标准名称 | 路由 Path | 权限（前端侧边栏可见） | 页面入口文件 |
| --- | --- | --- | --- | --- |
| 仪表盘 | `Dashboard` | `/dashboard` | `admin` / `pm` | `frontend/src/pages/Dashboard/index.tsx` |
| 产品线管理 | `ProductLines` | `/product-lines` | `admin` | `frontend/src/pages/ProductLines/index.tsx` |
| 全量功能库 | `Features` | `/features` | `admin` / `pm` | `frontend/src/pages/Features/index.tsx` |
| 迭代管理 | `Iterations` | `/iterations` | `admin` / `pm` | `frontend/src/pages/Iterations/index.tsx` |
| 冲突检测 | `Conflicts` | `/conflicts` | `admin` / `pm` | `frontend/src/pages/Conflicts/index.tsx` |
| 用户管理 | `Users` | `/users` | `admin` | `frontend/src/pages/Users/index.tsx` |

### 非菜单页（路由可达）
| 页面标准名称 | 路由 Path | 页面入口文件 |
| --- | --- | --- |
| `Login` | `/login` | `frontend/src/pages/Login/index.tsx` |

### 路由默认行为
- `/`：重定向到 `/dashboard`
- `*`：重定向到 `/`（进而到 `/dashboard`）

---

## 2. 菜单树（Menu Tree）

> 当前版本为**单层菜单**（无二级菜单）。

- 仪表盘 → `Dashboard`（`/dashboard`）
- 产品线管理 → `ProductLines`（`/product-lines`）
- 全量功能库 → `Features`（`/features`）
- 迭代管理 → `Iterations`（`/iterations`）
- 冲突检测 → `Conflicts`（`/conflicts`）
- 用户管理 → `Users`（`/users`）

---

## 3. 功能树（Feature Tree，按页面标准名称归档）

> 说明：本节仅沉淀“功能层级与命名”，后续需求会在此基础上继续细化到更小粒度（组件/按钮/弹窗/接口字段）。

### 3.1 `Dashboard`（仪表盘）
- 工作台概览
  - 欢迎文案展示
- 统计卡片区
  - 产品线数量
  - 迭代文档总数
  - 全量功能节点
  - 待处理冲突
- 最近上传文档
  - 列表展示（文件名 / Jira / 项目 / 状态）
  - 空状态（暂无上传文档）
- 待处理冲突检测
  - 列表展示（文件名 / 冲突数 / 描述）
  - 去处理（跳转 `Conflicts`，携带 `targetOrderId`）
  - 空状态（无待处理冲突任务）

### 3.2 `ProductLines`（产品线管理）
- 产品线列表
  - 搜索（按产品线名/负责人）
  - 卡片展示（名称 / 负责人 / 业务介绍）
- 产品线新增
  - 打开新增弹窗
  - 表单提交（名称/负责人/业务介绍）
- 产品线编辑
  - 打开编辑弹窗
  - 表单提交（更新）
- 产品线删除
  - 打开删除确认弹窗
  - 确认删除（软删）
- 权限视图
  - `admin`：可管理
  - `pm`：仅展示欢迎提示（不展示管理列表）

### 3.3 `Iterations`（迭代管理）
- 产品线切换
  - 产品线 Tab 切换（影响基线与文档列表）
- 上传新需求文档
  - 打开上传弹窗（`UploadDocumentModal`）
  - 上传并进入队列处理（状态流转）
- 当前合并需求基准（基线卡片）
  - 基线内容展示（HTML 富文本渲染）
  - 空状态（无基线）
  - 生成基线（按知识快照生成）
  - 下载基线（导出最新基线文档）
  - 编辑基线（全屏富文本编辑器）
  - 保存基准（提交基线 HTML）
- 文档上传记录（表格）
  - 字段展示：文档名称 / 项目与JIRA / 核心内容 / 状态 / 操作时间 / 操作
  - 状态展示：waiting/processing/conflict/success/failed/graph_processing/graph_failed
  - 行内操作
    - 查看（success，`ViewDocumentModal`）
    - 编辑/重传触发重试（多状态，`EditDocumentModal`）
    - 删除（非 success；graph_processing/graph_failed 被限制删除，`DeleteDocumentModal`）
    - 重试失败步骤（failed/graph_failed 且存在 aiTasks 时）

### 3.4 `Features`（全量功能库）
- 产品线切换
  - 产品线 Tab 切换（加载该产品线功能树）
- 功能树浏览
  - 展开/收起节点
  - 选择节点（右侧详情联动）
  - 节点类型展示：业务模块 / 具体功能
  - 节点变更标记（新增/修改/删除）
- 功能节点搜索
  - 左侧搜索输入（接口参数 `search`）
- 节点新增
  - 添加根模块
  - 在任意节点下新增子节点（模块/功能）
  - 父节点选择（下拉）
  - 节点类型选择（模块/功能）
- 节点编辑
  - 修改名称
  - 修改父节点（禁止选择自身及后代）
  - 修改节点类型（模块/功能）
- 节点删除
  - 删除确认（级联删除子节点）
- 节点历史记录（右侧详情）
  - 历史列表展示（关联文档/描述/时间/类型）
  - 历史记录搜索

### 3.5 `Conflicts`（冲突检测）
- 冲突工单列表（左侧）
  - 待处理列表（pending）
  - 已处理记录（resolved）
  - 选择工单查看详情
  - 从 `Dashboard` 跳转自动选中工单（`targetOrderId`）
- 工单详情（右侧）
  - 元信息展示（文档名/产品线/项目/状态）
  - 比对说明展示（compareMode/置信度/命中分片/覆盖功能/人工复核原因）
- 冲突项处理（逐条）
  - 基线 vs 新提交 对比展示
  - 采纳该版本（写入处理方案输入框）
  - 忽略此冲突（标记 ignored，并生成默认 resolutionText）
  - 提交处理方案（逐条 resolve）
  - 全部解决后进入“合并中…”状态轮询刷新

### 3.6 `Users`（用户管理）
- 用户列表
  - 列表字段：姓名 / 角色 / 所属产品线 / 状态 / 创建时间 / 操作
  - 当前登录用户标识（“当前”）
- 新增用户
  - 打开新增弹窗
  - 表单：姓名 / 初始密码 / 角色 / 所属产品线（多选、全选）
  - 保存提交
- 编辑用户
  - 打开编辑弹窗
  - 可选修改密码
  - 修改角色与所属产品线
  - 若编辑当前用户且角色变化：触发退出并跳转登录
- 启用/禁用用户
  - 禁用（非本人）
  - 启用（非本人）
- 角色联动
  - 角色为 admin：自动勾选所有产品线，且产品线选择不可编辑

### 3.7 `Login`（登录）
- 登录表单
  - 用户名/密码输入
  - 登录请求与错误提示
  - 登录成功写入 `token` 与 `user`，跳转 `/`（进而到 `Dashboard`）
- 状态提示
  - loading（登录中…）
  - 错误展示/Toast（特定错误文案）

---

## 4. 后续扩展规范（建议）

为保证需求对齐稳定，后续新增需求请尽量按以下格式描述：
- 页面：`<PageStandardName>`
- 功能路径：`<一级功能> / <二级功能> / <动作或子模块>`
- 影响对象：数据结构、接口、权限、埋点（如有）

