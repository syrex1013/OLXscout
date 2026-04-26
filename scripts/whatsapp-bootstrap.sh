#!/usr/bin/env bash
set -euo pipefail

echo "[1/3] Installing dependencies..."
npm install

echo "[2/3] Building core app..."
npm run build

echo "[3/3] Building WhatsApp integration..."
npm run build:whatsapp

echo ""
echo "Bootstrap complete."
echo "Next: run 'npm run prod:whatsapp' to start WhatsApp + Cloudflare tunnel."
