#!/bin/bash
# Pi Calendar first run. Written to the SD card's boot partition by the website's
# "Prepare an SD card" page (Settings -> Pi displays), together with config.env.
#
# Classic images: runs once before the normal first boot, started from
# cmdline.txt (systemd.run=...) exactly like Raspberry Pi Imager's firstrun.sh.
# cloud-init images: cloud-init already set the hostname, user and Wi-Fi, then
# runs this with --cloud-init from user-data.
#
# Either way it schedules firstboot.sh, which installs the app once Wi-Fi is up.
set +e

BOOT=/boot/firmware
[ -d "$BOOT/picalendar" ] || BOOT=/boot
DIR="$BOOT/picalendar"
# shellcheck disable=SC1091
. "$DIR/config.env"
MODE="${1:-}"
CUSTOM=/usr/lib/raspberrypi-sys-mods/imager_custom

if [ "$MODE" != "--cloud-init" ]; then
  # Hostname
  if [ -n "${PI_HOSTNAME:-}" ]; then
    if [ -x "$CUSTOM" ]; then
      "$CUSTOM" set_hostname "$PI_HOSTNAME"
    else
      CURRENT=$(tr -d " \t\n\r" </etc/hostname)
      echo "$PI_HOSTNAME" >/etc/hostname
      sed -i "s/127.0.1.1.*$CURRENT/127.0.1.1\t$PI_HOSTNAME/g" /etc/hosts
    fi
  fi

  # Login user. Setting it here also skips the "create a user" wizard on first boot.
  if [ -x /usr/lib/userconf-pi/userconf ]; then
    /usr/lib/userconf-pi/userconf "$PI_USER" "$PI_PASS_HASH"
  else
    id "$PI_USER" >/dev/null 2>&1 || useradd -m -G sudo,adm,video,input "$PI_USER"
    echo "$PI_USER:$PI_PASS_HASH" | chpasswd -e
  fi

  # SSH (optional)
  if [ "${ENABLE_SSH:-0}" = "1" ]; then
    if [ -x "$CUSTOM" ]; then "$CUSTOM" enable_ssh; else systemctl enable ssh; fi
  fi

  # Wi-Fi
  if [ -n "${WIFI_SSID:-}" ]; then
    if [ -x "$CUSTOM" ]; then
      "$CUSTOM" set_wlan "$WIFI_SSID" "$WIFI_PASSWORD" "$WIFI_COUNTRY"
    else
      CONN=/etc/NetworkManager/system-connections/picalendar-wifi.nmconnection
      {
        echo "[connection]"
        echo "id=picalendar-wifi"
        echo "uuid=$(cat /proc/sys/kernel/random/uuid)"
        echo "type=wifi"
        echo "[wifi]"
        echo "mode=infrastructure"
        echo "ssid=$WIFI_SSID"
        if [ -n "$WIFI_PASSWORD" ]; then
          echo "[wifi-security]"
          echo "key-mgmt=wpa-psk"
          echo "psk=$WIFI_PASSWORD"
        fi
        echo "[ipv4]"
        echo "method=auto"
        echo "[ipv6]"
        echo "method=auto"
      } >"$CONN"
      chmod 600 "$CONN"
      command -v raspi-config >/dev/null && raspi-config nonint do_wifi_country "$WIFI_COUNTRY"
      rfkill unblock wifi 2>/dev/null
      for f in /var/lib/systemd/rfkill/*:wlan; do [ -e "$f" ] && echo 0 >"$f"; done
    fi
  fi

  # Time zone
  if [ -n "${TIMEZONE:-}" ]; then
    if [ -x "$CUSTOM" ]; then
      "$CUSTOM" set_timezone "$TIMEZONE"
    else
      ln -sf "/usr/share/zoneinfo/$TIMEZONE" /etc/localtime
      echo "$TIMEZONE" >/etc/timezone
      dpkg-reconfigure -f noninteractive tzdata
    fi
  fi
fi

# Install the app on the next boot, once the network is up.
cat >/etc/systemd/system/picalendar-firstboot.service <<EOF
[Unit]
Description=Pi Calendar first-boot install
Wants=network-online.target
After=network-online.target
ConditionPathExists=$DIR/firstboot.sh

[Service]
Type=oneshot
ExecStart=/bin/bash $DIR/firstboot.sh
StandardOutput=journal+console
TimeoutStartSec=0

[Install]
WantedBy=multi-user.target
EOF
systemctl enable picalendar-firstboot.service

if [ "$MODE" = "--cloud-init" ]; then
  # Already in the normal boot: start it now (it waits for the network itself).
  systemctl start --no-block picalendar-firstboot.service
else
  # Don't run this script again; systemd reboots into the normal system next.
  sed -i 's| systemd.run.*||g' "$BOOT/cmdline.txt"
fi
exit 0
