#!/usr/bin/env bash
# Installs Smart Camera for the current user. Needs no root; for the virtual camera,
# run scripts/setup-virtual-camera.sh once with sudo.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN="${XDG_BIN_HOME:-$HOME/.local/bin}"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"

need() {
  command -v "$1" >/dev/null || { echo "Missing $1 (install $2)." >&2; exit 1; }
}
need uv uv
need bun bun
need ffmpeg ffmpeg
need v4l2-ctl v4l-utils
need gdbus glib2
need curl curl

echo "==> Python engine"
(cd "$ROOT/engine" && uv sync --frozen)

echo "==> AI models"
mkdir -p "$ROOT/engine/models"
fetch() {
  local file="$ROOT/engine/models/$1" url="$2" sum="$3"
  if [[ -f "$file" ]] && echo "$sum  $file" | sha256sum --check --status; then
    return
  fi
  curl -fL --progress-bar -o "$file.part" "$url"
  echo "$sum  $file.part" | sha256sum --check --status || { echo "Checksum mismatch for $1" >&2; exit 1; }
  mv "$file.part" "$file"
}
fetch rvm_mobilenetv3_fp32.onnx \
  https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp32.onnx \
  88d4531297118f595bf2fd60f6f566aec2e559393802d1f436c380f0cbbd2828
fetch face_detection_yunet_2023mar.onnx \
  https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx \
  8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4

echo "==> App"
(cd "$ROOT/app" && bun install --frozen-lockfile && bun run build && node -e 'require("electron")' >/dev/null)

echo "==> Launcher and menu entry"
mkdir -p "$BIN" "$APPS"
cat >"$BIN/smart-camera" <<LAUNCHER
#!/usr/bin/env bash
# Smart Camera. Options: --background, --toggle, --on, --off, --quit
exec "$ROOT/app/node_modules/electron/dist/electron" "$ROOT/app" "\$@"
LAUNCHER
chmod +x "$BIN/smart-camera"

cat >"$APPS/smart-camera.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Smart Camera
Comment=Auto-framing and background blur for your webcam
Comment[pt_BR]=Enquadramento automático e desfoque de fundo para a sua webcam
Comment[es]=Encuadre automático y desenfoque de fondo para tu webcam
Comment[fr]=Cadrage automatique et flou d’arrière-plan pour votre webcam
Comment[de]=Automatischer Bildausschnitt und Hintergrundunschärfe für deine Webcam
Comment[it]=Inquadratura automatica e sfocatura dello sfondo per la tua webcam
Exec=$BIN/smart-camera %U
Icon=$ROOT/app/resources/icon.png
Terminal=false
Categories=AudioVideo;Video;Utility;
Keywords=webcam;camera;blur;background;zoom;face;
StartupWMClass=smart-camera
Actions=toggle;quit;

[Desktop Action toggle]
Name=Turn the camera on or off
Name[pt_BR]=Ligar ou desligar a câmera
Name[es]=Encender o apagar la cámara
Name[fr]=Allumer ou éteindre la caméra
Name[de]=Kamera ein- oder ausschalten
Name[it]=Accendi o spegni la fotocamera
Exec=$BIN/smart-camera --toggle

[Desktop Action quit]
Name=Quit
Name[pt_BR]=Fechar
Name[es]=Salir
Name[fr]=Quitter
Name[de]=Beenden
Name[it]=Esci
Exec=$BIN/smart-camera --quit
DESKTOP
update-desktop-database "$APPS" 2>/dev/null || true

if ! grep -qsxE "Smart Camera|Camera Inteligente" /sys/devices/virtual/video4linux/*/name; then
  echo
  echo "No virtual camera yet. Create it once with:"
  echo "  sudo $ROOT/scripts/setup-virtual-camera.sh"
fi
echo
echo "Done. Open Smart Camera from the app menu, or run: smart-camera"
