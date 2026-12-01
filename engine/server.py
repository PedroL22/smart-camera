"""Bridge between the Electron app and the camera engine.

Protocol: one JSON message per line.
  stdin:  {"type": "set", "patch": {...}} | {"type": "reset", "section": "blur"|...|"all"}
          | {"type": "preview", "on": bool} | {"type": "refresh"} | {"type": "quit"}
  stdout: {"type": "config" | "info" | "status", ...}
Preview frames go to the descriptor in SMART_CAMERA_PREVIEW_FD, each one as a 4-byte
big-endian length followed by a JPEG.
Everything else the process prints (logs, ffmpeg, ONNX Runtime) goes to stderr.
"""

import copy
import json
import os
import sys
import threading
import time

import cv2

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# keep the protocol on a descriptor of its own; plain stdout becomes log output
_proto = os.fdopen(os.dup(1), "w", buffering=1)
os.dup2(2, 1)
sys.stdout = os.fdopen(1, "w", buffering=1)

import camera

RESTART_KEYS = {"camera", "output_width", "output_height", "capture_width", "capture_height", "fps"}
_out_lock = threading.Lock()


def emit(msg):
    with _out_lock:
        _proto.write(json.dumps(msg) + "\n")


class Server:
    def __init__(self):
        self.cfg = camera.load_config()
        self.engine = camera.Engine(self.cfg)
        self.ops = threading.Lock()  # start/stop/restart run one at a time, in order
        self.save_at = None
        self.quit = threading.Event()

    # -- outgoing
    def send_config(self):
        emit({"type": "config", "config": self.cfg})

    def camera_controls_info(self):
        try:
            return camera.camera_controls_info(camera.find_camera(self.cfg))
        except camera.EngineError:
            return {}

    def recommended(self, controls):
        rec = copy.deepcopy(camera.DEFAULTS)
        if controls:
            rec["camera_controls"] = camera.recommended_controls(controls)
        return rec

    def send_info(self):
        controls = self.camera_controls_info()
        try:
            output = camera.find_output(self.cfg)
        except camera.EngineError:
            output = None
        emit(
            {
                "type": "info",
                "cameras": [{"path": p, "name": n} for p, n in camera.list_cameras()],
                "controls": controls,
                "output": output,
                "outputName": camera.output_name(output),
                "recommended": self.recommended(controls),
            }
        )

    def send_status(self):
        e = self.engine
        emit(
            {
                "type": "status",
                "state": e.state,
                "error": e.error,
                "detail": e.detail,
                "running": e.running,
                "inUse": e.in_use,
                **e.stats,
            }
        )

    # -- actions
    def apply_enabled(self):
        with self.ops:
            if self.cfg["enabled"] and not self.engine.running:
                self.engine.start()
            elif not self.cfg["enabled"] and (self.engine.running or self.engine.state != "off"):
                self.engine.stop()

    def restart(self):
        with self.ops:
            if self.engine.running:
                self.engine.stop()
            if self.cfg["enabled"]:
                self.engine.start()

    def background(self, fn):
        threading.Thread(target=fn, daemon=True).start()

    def handle(self, msg):
        kind = msg.get("type")
        if kind == "set":
            patch = msg.get("patch") or {}
            for k, v in patch.items():
                if k == "camera_controls" and isinstance(v, dict):
                    for ck, cv in v.items():
                        if cv is None:
                            self.cfg["camera_controls"].pop(ck, None)
                        else:
                            self.cfg["camera_controls"][ck] = cv
                elif k in self.cfg:
                    self.cfg[k] = v
            self.save_at = time.monotonic() + 0.4
            if "camera_controls" in patch:
                self.engine.set_controls()
            if RESTART_KEYS & patch.keys():
                self.background(self.restart)
                if "camera" in patch:
                    self.background(self.send_info)
            if "enabled" in patch:
                self.background(self.apply_enabled)
            self.send_config()
        elif kind == "reset":
            section = msg.get("section", "all")
            keys = [k for name, ks in camera.SECTIONS.items() if section in (name, "all") for k in ks]
            rec = self.recommended(self.camera_controls_info() if "camera_controls" in keys else {})
            old = {k: self.cfg[k] for k in RESTART_KEYS}
            for k in keys:
                self.cfg[k] = copy.deepcopy(rec[k])
            self.save_at = time.monotonic()
            if "camera_controls" in keys:
                self.engine.set_controls()
            if old != {k: self.cfg[k] for k in RESTART_KEYS}:
                self.background(self.restart)
                self.background(self.send_info)
            self.send_config()
        elif kind == "preview":
            self.engine.set_preview(bool(msg.get("on")))
        elif kind == "refresh":
            self.send_config()
            self.send_status()
            self.background(self.send_info)
        elif kind == "quit":
            self.quit.set()

    def ticker(self):
        last = None
        while not self.quit.is_set():
            e = self.engine
            cur = (e.state, e.error, e.running, e.in_use, tuple(sorted(e.stats.items())))
            if cur != last:
                last = cur
                self.send_status()
            if self.save_at is not None and time.monotonic() >= self.save_at:
                self.save_at = None
                try:
                    camera.save_config(self.cfg)
                except OSError as err:
                    camera.log(f"could not save the config: {err}")
            time.sleep(0.25)

    def previewer(self, fd):
        seq = 0
        with os.fdopen(fd, "wb") as pipe:
            while not self.quit.is_set():
                frame, seq = self.engine.next_preview(seq)
                if frame is None:
                    continue
                small = cv2.resize(frame, (1280, 720)) if frame.shape[0] > 720 else frame
                ok, jpeg = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 82])
                if not ok:
                    continue
                try:
                    pipe.write(len(jpeg).to_bytes(4, "big") + jpeg.tobytes())
                    pipe.flush()
                except OSError:
                    return  # the app went away

    def run(self):
        self.send_config()
        self.background(self.send_info)
        self.background(self.ticker)
        preview_fd = os.environ.get("SMART_CAMERA_PREVIEW_FD")
        if preview_fd:
            self.background(lambda: self.previewer(int(preview_fd)))
        self.apply_enabled()

        def reader():
            for line in sys.stdin:
                line = line.strip()
                if not line:
                    continue
                try:
                    self.handle(json.loads(line))
                except Exception as err:  # noqa: BLE001
                    camera.log(f"bad message: {err}")
            self.quit.set()  # the app went away

        self.background(reader)
        self.quit.wait()
        if self.save_at is not None:
            camera.save_config(self.cfg)
        self.engine.stop()
        camera.log("engine closed")


if __name__ == "__main__":
    camera.log("engine started")
    Server().run()
