#!/usr/bin/env bash
# Pull the latest code, copy it into /opt/spotify-kiosk (keeping .env and
# the Spotify sign-in in data/), rebuild, and restart the screen.
# The new version is built next to the old one and only swapped in once the
# build succeeds, so a failed build leaves the screen working.
set -euo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${APP_DIR:-/opt/spotify-kiosk}"

echo "==> Pulling latest code"
git -C "$SRC" pull --ff-only

echo "==> Copying to $APP_DIR"
rsync -a --delete \
  --exclude node_modules --exclude .git --exclude data --exclude .env \
  --exclude dist --exclude dist-new \
  "$SRC/" "$APP_DIR/"

echo "==> Installing and building (a few minutes on a Pi 3B+)"
cd "$APP_DIR"
npm install --no-audit --no-fund
npm run build -- --outDir dist-new --emptyOutDir

echo "==> Switching to the new build"
rm -rf dist.old
if [ -d dist ]; then mv dist dist.old; fi
mv dist-new dist
rm -rf dist.old

echo "==> Restarting"
sudo systemctl restart spotify-kiosk.service
systemctl --user restart spotify-kiosk-browser.service
echo "Done."
