#!/usr/bin/env bash
# Lean kiosk session: started from ~/.bash_profile on the first console
# after autologin. "cage" is a tiny Wayland compositor that shows exactly one
# full-screen app, so no desktop, panel or file manager is loaded.
# When Chromium exits (e.g. update.sh restarts it), cage exits, the console
# logs in again automatically and this script runs again.

# Wait (up to ~60 s) for the kiosk backend so Chromium doesn't open on an
# error page.
for _ in $(seq 1 60); do
  if curl -fsS -o /dev/null http://127.0.0.1:4928/api/config; then break; fi
  sleep 1
done

exec cage -s -- chromium \
  --force-device-scale-factor="${KIOSK_SCALE:-1.25}" --kiosk --noerrdialogs --disable-infobars --disable-session-crashed-bubble \
  --disable-pinch --overscroll-history-navigation=0 \
  --password-store=basic --ozone-platform=wayland \
  --user-data-dir="$HOME/.config/spotify-kiosk-chromium" \
  "http://127.0.0.1:4928/?kiosk=1"
