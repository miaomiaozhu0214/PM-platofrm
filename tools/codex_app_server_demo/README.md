## 这是什么

这是一个**最小可运行**的 `codex_app_server` Python SDK demo，用来把 Codex（app-server v2）能力接到你自建应用里：

- **CLI demo**：本地命令行多轮对话、恢复 thread
- **HTTP demo（SSE）**：提供一个后端接口，前端可以用 EventSource/Fetch 流式消费

> 说明：`codex_app_server` SDK 本身是实验性的，并且当前实现对并发有硬限制：同一个 `Codex()` 实例同一时刻只能消费一个 turn（`Thread.run()` / `TurnHandle.stream()` / `TurnHandle.run()` 互斥）。这会直接影响你服务端的并发设计。

---

## 环境要求

- Python >= 3.10
- 你本机已能运行 `codex app-server`（按 OpenAI Codex 仓库说明完成本地鉴权/会话配置）

如果你还没装 `codex_app_server` SDK：

1. 克隆 `openai/codex` 仓库
2. 按其 `sdk/python/docs/getting-started.md` 方式在本地安装 SDK（通常是 `pip install -e .`）

该 SDK 目前不保证在 PyPI 上以稳定方式发布，所以这里不强行把它写死在 `requirements.txt` 里。

---

## 快速开始（CLI）

在本仓库根目录：

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r tools/codex_app_server_demo/requirements.txt
python tools/codex_app_server_demo/demo_cli.py --help
```

开始一个新 thread 并多轮对话：

```bash
python tools/codex_app_server_demo/demo_cli.py chat \
  --model gpt-5.4 \
  --effort high
```

恢复已有 thread：

```bash
python tools/codex_app_server_demo/demo_cli.py resume --thread-id thr_123 "继续刚才的话题"
```

---

## 快速开始（HTTP + SSE）

启动服务：

```bash
source .venv/bin/activate
pip install -r tools/codex_app_server_demo/requirements.txt
python tools/codex_app_server_demo/demo_http_sse.py
```

它会启动在 `http://127.0.0.1:8787`。

### SSE：创建 thread 并流式对话

浏览器侧（示例）：

```js
const params = new URLSearchParams({
  userId: "u1",
  message: "用三句话解释一下什么是票据贴现？",
});
const es = new EventSource(`http://127.0.0.1:8787/sse/chat?${params.toString()}`);
es.onmessage = (e) => {
  const evt = JSON.parse(e.data);
  if (evt.type === "delta") {
    // 这里接 token/片段（如果底层通知里可提取）
    console.log(evt.text);
  } else if (evt.type === "final") {
    console.log("FINAL:", evt.text);
    es.close();
  } else if (evt.type === "error") {
    console.error(evt);
    es.close();
  }
};
```

> 注意：为了 demo 简洁，这里把“每个 userId 对应一个 Codex 实例 + 一个 thread”做了最简单的内存映射。生产上你需要：线程 ID 持久化、并发队列/锁、以及多进程/多机的状态协调。

