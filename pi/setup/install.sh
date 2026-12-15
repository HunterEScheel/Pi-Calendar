#!/usr/bin/env bash
# Turns a fresh Raspberry Pi OS Lite (Bookworm, 32-bit) on a Pi Zero W into a
# dedicated Pi Calendar appliance. Run on the Pi from a checkout of this repo:
#
#   sudo ./pi/setup/install.sh [--read-only]
#
# Idempotent: safe to re-run after `git pull` to update the app.
set -euo pipefail

if [[ $EUID -ne 0 ]]; then echo "run with sudo" >&2; exit 1; fi
READ_ONLY=0
[[ "${1:-}" == "--read-only" ]] && READ_ONLY=1

SRC="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/picalendar
BOOT=/boot/firmware
[[ -d $BOOT ]] || BOOT=/boot

echo "==> Packages (all from apt: no compiling on the Zero W)"
apt-get update
apt-get install -y --no-install-recommends \
  python3 python3-pygame python3-requests python3-websocket \
  fonts-dejavu-core tzdata ca-certificates \
  libgl1-mesa-dri libegl1 libegl-mesa0 libgles2 libgbm1
# ^ Mesa/EGL: SDL's KMS/DRM video driver needs them to open a fullscreen window
#   ("EGL not initialized" otherwise). They're only "recommended", so
#   --no-install-recommends skips them unless listed.

echo "==> App user and files"
id picalendar &>/dev/null || useradd --system --home-dir /var/lib/picalendar --shell /usr/sbin/nologin picalendar
usermod -aG video,render,input picalendar
install -d -m 0755 "$APP"
rm -rf "$APP/picalendar"
cp -r "$SRC/picalendar" "$APP/"
find "$APP" -name '__pycache__' -prune -exec rm -rf {} +
# Files copied over from Windows (scp) can arrive as owner-only (700/600);
# the app runs as the 'picalendar' user, so make the code root-owned and world-readable.
chown -R root:root "$APP"
chmod -R u=rwX,go=rX "$APP"
if [[ ! -f /etc/picalendar.env ]]; then
  install -m 0644 "$SRC/setup/picalendar.env.example" /etc/picalendar.env
  echo "!! Edit /etc/picalendar.env (Supabase URL + publishable key), then: sudo systemctl restart picalendar"
fi
install -m 0644 "$SRC/setup/picalendar.service" /etc/systemd/system/picalendar.service

echo "==> Appliance tuning"
# Free RAM and CPU on the single-core Zero W.
for svc in bluetooth hciuart triggerhappy ModemManager avahi-daemon cups apt-daily.timer apt-daily-upgrade.timer man-db.timer; do
  systemctl disable --now "$svc" 2>/dev/null || true
done
# Console: no blanking, no boot text/cursor on the display.
CMDLINE="$BOOT/cmdline.txt"
if ! grep -q "consoleblank=0" "$CMDLINE"; then
  sed -i '1 s/$/ consoleblank=0 logo.nologo vt.global_cursor_default=0 quiet loglevel=3/' "$CMDLINE"
fi
CONFIG="$BOOT/config.txt"
grep -q "^# picalendar" "$CONFIG" || cat >> "$CONFIG" <<'CFG'

# picalendar
disable_splash=1
dtoverlay=disable-bt
gpu_mem=64
# KMS driver for SDL kmsdrm (default on Bookworm; kept explicit)
dtoverlay=vc4-kms-v3d
CFG
# Keep the clock right; the display shows it.
timedatectl set-ntp true || true
# Keep logs in RAM-friendly bounds.
mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=20M\n' > /etc/systemd/journald.conf.d/picalendar.conf

# A desktop session (full Raspberry Pi OS) grabs the display, and the app then
# fails with "kmsdrm not available". This is a dedicated display: boot to console.
if [[ "$(systemctl get-default)" == "graphical.target" ]] || systemctl is-enabled --quiet display-manager.service 2>/dev/null; then
  echo "==> Desktop detected: switching to console boot (undo: sudo raspi-config -> System -> Boot -> Desktop)"
  command -v raspi-config >/dev/null && raspi-config nonint do_boot_behaviour B1 || true
  systemctl set-default multi-user.target
  systemctl disable display-manager.service 2>/dev/null || true
  NEEDS_REBOOT=1
fi

systemctl daemon-reload
systemctl disable getty@tty1.service 2>/dev/null || true
systemctl enable picalendar.service
systemctl restart picalendar.service || true

if [[ $READ_ONLY == 1 ]]; then
  echo "==> Enabling read-only root (overlayfs). Device secret lives in /var/lib/picalendar,"
  echo "    so pair the display BEFORE enabling this or pairing is lost on reboot."
  raspi-config nonint do_overlayfs 0
  echo "Reboot to apply. Disable later with: sudo raspi-config nonint do_overlayfs 1"
fi

if [[ "${NEEDS_REBOOT:-0}" == 1 ]]; then
  echo "==> Reboot to finish: sudo reboot"
fi
echo "==> Done. Logs: journalctl -u picalendar -f"
