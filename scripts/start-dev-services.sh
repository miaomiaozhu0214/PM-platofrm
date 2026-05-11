#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
FRONTEND_ROOT="$PROJECT_ROOT/frontend"
BACKEND_PORT="${BACKEND_PORT:-${PORT:-3000}}"
FRONTEND_PORT="${FRONTEND_PORT:-5173}"
LOG_DIR="$PROJECT_ROOT/logs"
BACKEND_LOG="$LOG_DIR/backend-dev.log"
FRONTEND_LOG="$LOG_DIR/frontend-dev.log"

mkdir -p "$LOG_DIR"

stop_port() {
  local port="$1"
  local name="$2"
  local pids

  pids="$(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)"
  if [[ -z "$pids" ]]; then
    echo "==> $name 未运行（端口 $port 空闲）"
    return 0
  fi

  echo "==> $name 已运行（端口 $port），准备重启：$pids"
  echo "$pids" | xargs kill 2>/dev/null || true
  sleep 1

  pids="$(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)"
  if [[ -n "$pids" ]]; then
    echo "==> $name 普通停止未完成，强制停止：$pids"
    echo "$pids" | xargs kill -9 2>/dev/null || true
  fi
}

stop_project_processes() {
  # 先停止项目内 dev server 父子进程，避免 ts-node-dev/vite 自动拉起子进程。
  pkill -f "$PROJECT_ROOT/node_modules/.bin/ts-node-dev --respawn --transpile-only src/index.ts" 2>/dev/null || true
  pkill -f "$PROJECT_ROOT/node_modules/ts-node-dev/lib/wrap.js src/index.ts" 2>/dev/null || true
  pkill -f "$FRONTEND_ROOT/node_modules/.bin/vite --host" 2>/dev/null || true
}

wait_for_url() {
  local url="$1"
  local name="$2"
  local attempts="${3:-30}"

  for ((i = 1; i <= attempts; i++)); do
    if curl -fsS -m 2 "$url" >/dev/null 2>&1; then
      echo "==> $name 启动成功：$url"
      return 0
    fi
    sleep 1
  done

  echo "==> $name 启动后未通过检查：$url"
  return 1
}

start_backend() {
  echo "==> 启动后端（端口 ${BACKEND_PORT}）"
  cd "$PROJECT_ROOT"
  PORT="$BACKEND_PORT" nohup npm run dev > "$BACKEND_LOG" 2>&1 &
  echo "    PID: $!"
  echo "    日志: $BACKEND_LOG"
}

start_frontend() {
  echo "==> 启动前端（端口 ${FRONTEND_PORT}）"
  cd "$FRONTEND_ROOT"
  nohup npm run dev -- --port "$FRONTEND_PORT" > "$FRONTEND_LOG" 2>&1 &
  echo "    PID: $!"
  echo "    日志: $FRONTEND_LOG"
}

echo "==> PM-Platform-AI 前后端启动/重启"
echo "    项目: $PROJECT_ROOT"

stop_project_processes
stop_port "$BACKEND_PORT" "后端"
stop_port "$FRONTEND_PORT" "前端"

start_backend
start_frontend

backend_ok=0
frontend_ok=0
wait_for_url "http://localhost:$BACKEND_PORT/health" "后端" 30 || backend_ok=$?
wait_for_url "http://localhost:$FRONTEND_PORT/" "前端" 30 || frontend_ok=$?

if [[ "$backend_ok" -ne 0 || "$frontend_ok" -ne 0 ]]; then
  echo "==> 存在服务未通过健康检查，请查看日志："
  echo "    后端: $BACKEND_LOG"
  echo "    前端: $FRONTEND_LOG"
  exit 1
fi

echo "==> 全部服务已就绪"