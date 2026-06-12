# PM-Platform-AI 文档站（初版）

本站由 **[MkDocs Material](https://squidfunk.github.io/mkdocs-material/)** 将仓库根目录下的 **`API_DOCS_v1.2.md`**（通过 `docs/` 下符号链接引用）渲染为 **HTML**，便于侧边导航、搜索与移动端阅读。

!!! tip "阅读入口"

    左侧导航选择 **「完整 API 文档」**，或直接打开 [完整 API 文档](API_DOCS_v1.2.md)。

## 产品治理路线图

- [历史需求文档统一管理：澄清答复与实施路线图](requirements-governance-roadmap.md) — 云租 P0/P1 验收、混合真相源、迭代导入与平台衔接。

---

## 本地预览

在项目根目录执行（需已安装 Python 3）：

```bash
pip install -r requirements-docs.txt
mkdocs serve
```

浏览器访问终端提示的地址（一般为 `http://127.0.0.1:8000`）。

## 生成静态文件

```bash
mkdocs build
```

输出目录：`site_api_docs/`（已在 `.gitignore` 中忽略，可自行打包部署到任意静态站点托管）。

---

## 与源文档的关系

`docs/API_DOCS_v1.2.md` 为指向仓库根目录 `API_DOCS_v1.2.md` 的 **符号链接**，请勿单独编辑；修改接口说明请编辑根目录源文件后重新 `mkdocs serve` / `build`。

若某环境不支持符号链接，可将根目录 `API_DOCS_v1.2.md` 复制到 `docs/API_DOCS_v1.2.md` 代替。
