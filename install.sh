#!/bin/sh
set -eu

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo 'Установите Node.js 22.11 или новее вместе с npm.' >&2
  exit 1
fi

if ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || major === 22 && minor >= 11 ? 0 : 1)'; then
  echo 'Нужен Node.js 22.11 или новее.' >&2
  exit 1
fi

npm ci --omit=dev
echo 'Установка завершена. Запустите npm start и откройте http://127.0.0.1:4173'
