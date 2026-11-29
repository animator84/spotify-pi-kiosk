#!/usr/bin/env bash
# Switch the Pi between:
#   lean    - boot straight into the player (console autologin + cage),
#             no Raspberry Pi desktop. Uses less memory and boots faster.
#   desktop - the normal desktop with the player opened on top (as before).
# Usage: deploy/lean-boot.sh lean | desktop
set -euo pipefail
MODE="${1:-}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROFILE="$HOME/.bash_profile"
START='# >>> spotify-kiosk lean session >>>'
END='# <<< spotify-kiosk lean session <<<'

remove_profile_block() {
  [ -f "$PROFILE" ] || return 0
  sed -i "/^$START\$/,/^$END\$/d" "$PROFILE"
}

case "$MODE" in
  lean)
    echo "==> Installing cage (minimal kiosk compositor)"
    sudo apt-get install -y cage curl
    install -m 0755 "$HERE/kiosk-session.sh" "$HOME/.kiosk-session.sh"

    echo "==> Starting the player from the first console after login"
    remove_profile_block
    cat >> "$PROFILE" <<PROFILE_EOF
$START
# (bash skips ~/.profile when ~/.bash_profile exists, so load it here)
[ -f "\$HOME/.profile" ] && . "\$HOME/.profile"
if [ -z "\${WAYLAND_DISPLAY:-}" ] && [ "\$(tty)" = "/dev/tty1" ]; then
  exec "\$HOME/.kiosk-session.sh"
fi
$END
PROFILE_EOF

    echo "==> Turning off the desktop version of the player"
    systemctl --user disable spotify-kiosk-browser.service 2>/dev/null || true

    echo "==> Boot to console with automatic login"
    sudo raspi-config nonint do_boot_behaviour B2
    touch "$HOME/.spotify-kiosk-lean"
    echo "Done. Run: sudo reboot"
    ;;
  desktop)
    remove_profile_block
    rm -f "$HOME/.spotify-kiosk-lean"
    systemctl --user enable spotify-kiosk-browser.service
    echo "==> Boot to desktop with automatic login"
    sudo raspi-config nonint do_boot_behaviour B4
    echo "Done. Run: sudo reboot"
    ;;
  *)
    echo "Usage: $0 lean | desktop" >&2
    exit 1
    ;;
esac
