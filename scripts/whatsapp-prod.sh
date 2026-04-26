#!/usr/bin/env bash
set -euo pipefail

PORT="${WHATSAPP_PORT:-3001}"
APP_CMD=(node "./dist-whatsapp/integrations/whatsapp/server.js")
APP_PID=""
TUNNEL_PID=""

cleanup() {
  if [[ -n "$TUNNEL_PID" ]] && kill -0 "$TUNNEL_PID" 2>/dev/null; then
    kill "$TUNNEL_PID" 2>/dev/null || true
  fi
  if [[ -n "$APP_PID" ]] && kill -0 "$APP_PID" 2>/dev/null; then
    kill "$APP_PID" 2>/dev/null || true
  fi
}

trap cleanup EXIT INT TERM

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "Error: cloudflared is not installed."
  echo "Install it first: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/"
  exit 1
fi

echo "[1/3] Installing dependencies and building..."
npm run bootstrap:whatsapp

echo "[2/3] Starting WhatsApp webhook server on port ${PORT}..."
"${APP_CMD[@]}" &
APP_PID=$!

sleep 2
if ! kill -0 "$APP_PID" 2>/dev/null; then
  echo "Error: WhatsApp server failed to start."
  exit 1
fi

echo "[3/3] Starting Cloudflare tunnel..."
if [[ -n "${CLOUDFLARED_TUNNEL_TOKEN:-}" ]]; then
  echo "Using static named tunnel via CLOUDFLARED_TUNNEL_TOKEN."
  cloudflared tunnel run --token "${CLOUDFLARED_TUNNEL_TOKEN}" &
elif [[ -f "./integrations/whatsapp/cloudflared/config.yml" ]]; then
  echo "Using static named tunnel via integrations/whatsapp/cloudflared/config.yml."
  cloudflared tunnel --config "./integrations/whatsapp/cloudflared/config.yml" run &
else
  echo "Warning: static tunnel token/config not found. Falling back to temporary quick tunnel."
  echo "Set CLOUDFLARED_TUNNEL_TOKEN for a stable production URL."
  cloudflared tunnel --url "http://localhost:${PORT}" &
fi
TUNNEL_PID=$!

wait "$APP_PID"
