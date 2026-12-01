# Smart Camera

Auto-framing and background blur for your webcam on Linux. Smart Camera follows your face with a smooth zoom, blurs everything behind you, and sends the result to a virtual camera that works in any call app (Meet, Zoom, Discord, Teams, OBS…).

> [!WARNING]
> **Tested only on CachyOS with KDE Plasma (Wayland)**, on one laptop with an NVIDIA RTX 3050 Laptop GPU and a Fifine K420 webcam.
> Other distributions, desktops, GPUs and webcams have **not been tested**. Expect rough edges anywhere else, and please open an issue with what you find.

## Features

- **Background blur that keeps only you sharp.** Robust Video Matting runs on the GPU and cuts you out frame by frame. Only the silhouette that contains your face stays sharp: anyone walking behind you is blurred, and when nobody is in front of the camera, the whole image is blurred.
- **Halo-free blur.** The background is blurred without you in it, so there's no dark outline around your hair and shoulders.
- **Auto-framing.** YuNet finds your face and a critically damped spring moves the crop: it frames you instantly when it first sees you, follows smoothly, and ignores small movements so the image doesn't shake.
- **On demand.** The webcam only turns on while an app is using the virtual camera or the preview is on screen. The rest of the time it stays off and the GPU can idle.
- **Live preview.** The window shows exactly what call apps receive, and works alongside them.
- **Every setting, live.** Blur strength, who stays sharp, zoom, framing speed and stability, and the webcam's own image controls (brightness, contrast, saturation, gain, white balance). Changes apply instantly and are saved.
- **Runs in the background.** Closing the window keeps it in the system tray. It can open at login, and the camera comes back the way you left it.
- **Follows your desktop.** Language (English, Português, Español, Français, Deutsch, Italiano) and light/dark theme are picked up automatically, including the KDE accent color.

## Requirements

- Linux with `v4l2loopback` (CachyOS ships it with the kernel; elsewhere install `v4l2loopback-dkms`)
- An NVIDIA GPU with a recent driver (it falls back to the CPU, but slowly)
- `ffmpeg`, `v4l-utils`, `glib2` (for `gdbus`), `curl`
- [`uv`](https://docs.astral.sh/uv/) and [`bun`](https://bun.sh)
- A webcam that delivers MJPEG at 1920×1080 and 30 fps

## Install

```bash
git clone https://github.com/PedroL22/smart-camera.git
cd smart-camera
./scripts/install.sh                     # engine, models, app, menu entry
sudo ./scripts/setup-virtual-camera.sh   # the "Smart Camera" virtual webcam (once)
```

Then open **Smart Camera** from the app menu and pick the **Smart Camera** camera in your call app.

## Command line

```bash
smart-camera               # open the window
smart-camera --background  # start in the tray (used at login)
smart-camera --toggle      # turn the camera on or off
smart-camera --on | --off
smart-camera --quit
```

## How it works

```
webcam ──ffmpeg (MJPEG→BGR)──► engine (Python) ──pyvirtualcam──► /dev/video20 "Smart Camera" ──► call app
                                 │  RVM matting (ONNX Runtime, CUDA)
                                 │  YuNet faces (OpenCV)
                                 │
                                 ├── JSON lines over stdio ──┐
                                 └── preview frames (JPEG) ──┴──► app (Electron + React)
```

v4l2loopback serves one reader at a time, so the preview comes straight from the engine and the virtual camera stays free for the call app. The module's reader events tell the engine when to open the webcam.

- `engine/camera.py`: capture, matting, face detection, framing and compositing. Matting and face detection run on one thread while the previous frame is composed on another, and each frame travels with its own matte, so the blur never lags behind you.
- `engine/server.py`: the bridge the app talks to, one JSON message per line.
- `app/`: Electron, React 19, Tailwind CSS 4 and [shadcn/ui](https://ui.shadcn.com), built with electron-vite and checked with TypeScript, Oxlint and Oxfmt.

Settings live in `~/.config/smart-camera/config.json` and the engine log in `~/.local/state/smart-camera/engine.log`.

## Development

```bash
cd app
bun run dev      # app with hot reload
bun run check    # typecheck + Oxlint + Oxfmt + build

cd ../engine
uv run ruff check && uv run ruff format --check
```

## Third-party assets

The install script downloads these models; they aren't part of this repository.

- [Robust Video Matting](https://github.com/PeterL1n/RobustVideoMatting) (`rvm_mobilenetv3_fp32.onnx`), GPL-3.0
- [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) (`face_detection_yunet_2023mar.onnx`), MIT

The app and tray icons in `app/resources/` are rendered from KDE's [Breeze icons](https://invent.kde.org/frameworks/breeze-icons), LGPL-3.0.

## License

Released under the [MIT License](./LICENSE).
