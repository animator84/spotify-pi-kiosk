#!/usr/bin/env bash
# Lets the player play through Bluetooth speakers.
#
#   ~/spotify-pi-kiosk/deploy/setup-bluetooth.sh
#
# Run it once, as the normal user (not with sudo). It:
#   1. installs Raspotify, so the Pi itself becomes a Spotify speaker,
#   2. sends Raspotify's sound to your desktop's audio (PipeWire), which plays
#      through whichever Bluetooth speaker is connected,
#   3. signs Raspotify in as whoever is listening on the player,
#   4. turns on "Add Bluetooth speaker" in Play on.
#
# Tip: on a Raspberry Pi 3B+, Wi-Fi and Bluetooth share one radio. If the sound
# stutters, connect the Pi to your router's 5 GHz Wi-Fi.
set -euo pipefail

# Where the player is installed (update.sh copies the code there).
APP_DIR="${APP_DIR:-/opt/spotify-kiosk}"
ENV_FILE="$APP_DIR/.env"
USER_NAME="$(id -un)"
USER_UID="$(id -u)"
KIOSK_NAME_DEFAULT="$(hostname) player"

if [ "$USER_UID" = "0" ]; then
  echo "Run this as your normal user, not with sudo." >&2
  exit 1
fi
if [ ! -f "$ENV_FILE" ]; then
  echo "Can't find $ENV_FILE. Install the player first (deploy/install-pi.sh)." >&2
  exit 1
fi

# Writes KEY="value" into a file (replacing a KEY= or #KEY= line), quoting the
# value safely whatever characters it has. Usage: write_kv FILE KEY VALUE
write_kv() {
  node - "$@" <<'NODE'
const fs = require("node:fs");
const [file, key, value] = process.argv.slice(2);
const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8").replace(/\n+$/, "") : "";
const lines = text ? text.split("\n") : [];
// Characters that mean something inside quotes (" \\ $ `) are dropped.
const line = `${key}="${String(value).replace(/["\\$`]/g, "")}"`;
let found = false;
const next = [];
for (const entry of lines) {
  if (entry.startsWith(`${key}=`) || entry.startsWith(`#${key}=`)) {
    if (!found) next.push(line);
    found = true;
  } else {
    next.push(entry);
  }
}
if (!found) next.push(line);
fs.writeFileSync(file, `${next.join("\n").replace(/\n+$/, "")}\n`);
NODE
}
set_env() { write_kv "$ENV_FILE" "$1" "$2"; }

# Keep the name chosen last time; KIOSK_NAME=... overrides it.
EXISTING_NAME="$(sed -n 's/^KIOSK_CONNECT_NAME="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' "$ENV_FILE" | tail -1)"
KIOSK_NAME="${KIOSK_NAME:-${EXISTING_NAME:-$KIOSK_NAME_DEFAULT}}"

echo "==> Bluetooth"
sudo apt-get install -y bluez >/dev/null
sudo systemctl enable --now bluetooth.service
sudo usermod -aG bluetooth "$USER_NAME"
sudo rfkill unblock bluetooth 2>/dev/null || true

echo "==> Raspotify (the Pi's own Spotify player)"
if ! systemctl list-unit-files raspotify.service >/dev/null 2>&1 || ! systemctl list-unit-files raspotify.service | grep -q raspotify; then
  curl -sSL https://dtcooper.github.io/raspotify/install.sh | sh
fi

sudo mkdir -p /etc/raspotify
sudo touch /etc/raspotify/conf
CONF_TMP="$(mktemp)"
sudo cat /etc/raspotify/conf > "$CONF_TMP"
set_conf() { write_kv "$CONF_TMP" "$1" "$2"; }
set_conf LIBRESPOT_NAME "$KIOSK_NAME"
set_conf LIBRESPOT_BACKEND "pulseaudio"
set_conf LIBRESPOT_ONEVENT "/usr/local/bin/spotify-kiosk-raspotify-event"
# Let Raspotify remember an account that links it from a phone (Spotify app >
# speaker icon > this player), so it stays signed in after a restart.
sed -i 's/^LIBRESPOT_DISABLE_CREDENTIAL_CACHE=/#LIBRESPOT_DISABLE_CREDENTIAL_CACHE=/' "$CONF_TMP"
sudo install -m 0644 -o root -g root "$CONF_TMP" /etc/raspotify/conf
rm -f "$CONF_TMP"
sudo install -m 0755 "$APP_DIR/deploy/spotify-kiosk-raspotify-event" /usr/local/bin/spotify-kiosk-raspotify-event

# Raspotify normally runs as its own user with no access to the desktop's
# sound. Run it as this user instead, talking to PipeWire's PulseAudio socket,
# and give it the player's Spotify sign-in.
sudo mkdir -p /etc/systemd/system/raspotify.service.d
# Its own file, so re-running install-pi.sh (which writes spotify-kiosk.conf)
# doesn't undo it.
sudo tee /etc/systemd/system/raspotify.service.d/zz-spotify-kiosk-bluetooth.conf >/dev/null <<EOF
[Unit]
# Start after the player so it gets a fresh Spotify sign-in.
After=spotify-kiosk.service
Wants=spotify-kiosk.service

[Service]
DynamicUser=no
User=${USER_NAME}
Group=${USER_NAME}
SupplementaryGroups=audio
# Raspotify's own sandboxing hides /run/user, where the sound socket lives.
ProtectHome=no
PrivateUsers=no
RemoveIPC=no
Environment=XDG_RUNTIME_DIR=/run/user/${USER_UID}
Environment=PULSE_SERVER=unix:/run/user/${USER_UID}/pulse/native
EnvironmentFile=-${APP_DIR}/data/connect-token.env
EOF

echo "==> Letting the player restart Raspotify when you switch profiles"
RULE="/etc/sudoers.d/spotify-kiosk-raspotify"
TMP_RULE="$(mktemp)"
echo "${USER_NAME} ALL=(root) NOPASSWD: /usr/bin/systemctl restart raspotify.service" > "$TMP_RULE"
if sudo visudo -cf "$TMP_RULE" >/dev/null; then
  sudo install -m 0440 -o root -g root "$TMP_RULE" "$RULE"
fi
rm -f "$TMP_RULE"

echo "==> Turning on Bluetooth speakers in the player"
set_env SPOTIFY_SYNC_CONNECT_TOKEN "1"
set_env SPOTIFY_CONNECT_TOKEN_PATH "./data/connect-token.env"
set_env SPOTIFY_BLUETOOTH_AUDIO "1"
set_env KIOSK_CONNECT_NAME "$KIOSK_NAME"

sudo systemctl daemon-reload
sudo systemctl restart spotify-kiosk.service
sleep 3
sudo systemctl enable raspotify.service >/dev/null 2>&1 || true
sudo systemctl restart raspotify.service

echo
echo "Done. On the player: Speaker > Add Bluetooth speaker."
echo "The Pi shows up in Spotify as \"${KIOSK_NAME}\"."
echo "(Log out and back in, or reboot, once so the Bluetooth group change applies.)"
