#!/usr/bin/env bash
# Pull the latest code, copy it into /opt/spotify-kiosk (keeping .env and
# the Spotify sign-in in data/), rebuild, and restart the screen.
set -euo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${APP_DIR:-/opt/spotify-kiosk}"

echo "==> Pulling latest code"
git -C "$SRC" pull --ff-only

echo "==> Copying to $APP_DIR"
rsync -a --delete \
  --exclude node_modules --exclude .git --exclude data --exclude .env \
  "$SRC/" "$APP_DIR/"

echo "==> Installing and building (a few minutes on a Pi 3B+)"
cd "$APP_DIR"
npm install --no-audit --no-fund
npm run build

echo "==> Restarting"
sudo systemctl restart spotify-kiosk.service
systemctl --user restart spotify-kiosk-browser.service
echo "Done."
