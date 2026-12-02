#!/bin/bash
# Pi Calendar first-boot install. Started once by picalendar-firstboot.service
# (set up by firstrun.sh) after the network is up. Installs the app from the
# files the website copied onto the boot partition, then removes the secrets
# (Wi-Fi password, device key) from the boot partition and reboots.
set -u

BOOT=/boot/firmware
[ -d "$BOOT/picalendar" ] || BOOT=/boot
DIR="$BOOT/picalendar"
# shellcheck disable=SC1091
. "$DIR/config.env"

say() {
  echo "Pi Calendar: $*"
  echo "Pi Calendar: $*" >/dev/tty1 2>/dev/null || true
}

say "setting up. This takes 10-20 minutes on a Pi Zero; the calendar appears when it's done."

# Wait for the internet (Wi-Fi can take a moment after boot).
for i in $(seq 1 90); do
  if getent hosts deb.debian.org >/dev/null 2>&1 || getent hosts archive.raspberrypi.com >/dev/null 2>&1; then
    break
  fi
  [ "$i" = 1 ] && say "waiting for Wi-Fi \"${WIFI_SSID:-}\"..."
  sleep 10
done

# App configuration (install.sh keeps an existing /etc/picalendar.env).
# Read by systemd (EnvironmentFile), so plain KEY=value: URLs and keys have no
# spaces or quotes.
cat >/etc/picalendar.env <<EOF
# Written by the Pi Calendar SD card installer.
PICAL_SUPABASE_URL=$PICAL_SUPABASE_URL
PICAL_SUPABASE_KEY=$PICAL_SUPABASE_KEY
PICAL_WEB_URL=${PICAL_WEB_URL:-}
PICAL_GROUP_MODE=${PICAL_GROUP_MODE:-lanes}
PICAL_REFRESH_MINUTES=15
PICAL_FULLSCREEN=1
PICAL_STATE_DIR=/var/lib/picalendar
PICAL_LOG=INFO
EOF
chmod 644 /etc/picalendar.env

# Pre-registered display: no pairing code needed.
install -d -m 0700 /var/lib/picalendar
if [ -n "${DEVICE_SECRET:-}" ] && [ ! -f /var/lib/picalendar/device.json ]; then
  printf '{"secret": "%s"}\n' "$DEVICE_SECRET" >/var/lib/picalendar/device.json
  chmod 600 /var/lib/picalendar/device.json
fi

export DEBIAN_FRONTEND=noninteractive
OK=0
for attempt in 1 2 3; do
  say "installing (attempt $attempt)..."
  if bash "$DIR/app/setup/install.sh"; then
    OK=1
    break
  fi
  sleep 30
done
if [ "$OK" != 1 ]; then
  say "install failed. Plug in a keyboard or SSH in and run: journalctl -u picalendar-firstboot"
  exit 1
fi
chown -R picalendar:picalendar /var/lib/picalendar

# Done: never run again, and don't leave the Wi-Fi password / device key on the card.
systemctl disable picalendar-firstboot.service
rm -f "$DIR/config.env" "$DIR/firstboot.sh"
say "done. Restarting..."
sleep 3
systemctl reboot
