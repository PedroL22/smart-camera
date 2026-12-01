#!/usr/bin/env bash
# Creates the "Smart Camera" virtual webcam (v4l2loopback) now and at every boot.
# Usage: sudo scripts/setup-virtual-camera.sh
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run with sudo." >&2; exit 1; }

modinfo v4l2loopback >/dev/null 2>&1 || {
  echo "v4l2loopback is not available. Install it (for example: pacman -S v4l2loopback-dkms)." >&2
  exit 1
}

echo v4l2loopback >/etc/modules-load.d/smart-camera.conf
# /dev/video20 is Smart Camera. /dev/video21 is kept for OBS's own virtual camera, because
# the module options are shared and OBS can't add a device once the module is loaded.
cat >/etc/modprobe.d/smart-camera.conf <<'CONF'
options v4l2loopback devices=2 video_nr=20,21 card_label="Smart Camera,OBS Virtual Camera" exclusive_caps=1,1
CONF
# configs from earlier versions
rm -f /etc/modules-load.d/camera-inteligente.conf /etc/modprobe.d/camera-inteligente.conf

if modprobe -r v4l2loopback 2>/dev/null; then
  modprobe v4l2loopback
  echo "Virtual camera ready: $(grep -lx 'Smart Camera' /sys/devices/virtual/video4linux/*/name | sed -E 's#.*/(video[0-9]+)/name#/dev/\1#')"
else
  echo "A virtual camera is in use right now. Close the apps using it (or reboot) to apply."
fi
