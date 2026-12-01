"""Smart Camera engine: auto-framing and background blur for a webcam.

Reads the webcam through ffmpeg, cuts you out with Robust Video Matting (on the GPU
through ONNX Runtime), finds faces with YuNet, moves the crop with a critically damped
spring and writes the result to a v4l2loopback virtual camera that any call app can use.
"""

import copy
import fcntl
import glob
import json
import os
import re
import select
import struct
import subprocess
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np
import onnxruntime as ort
import pyvirtualcam

ENGINE_DIR = os.path.dirname(os.path.abspath(__file__))
MODELS = os.environ.get("SMART_CAMERA_MODELS", os.path.join(ENGINE_DIR, "models"))
CONFIG_PATH = os.path.join(
    os.environ.get("XDG_CONFIG_HOME", os.path.expanduser("~/.config")), "smart-camera", "config.json"
)
VIRTUAL_CAMERA_NAMES = ("Smart Camera", "Camera Inteligente")

DEFAULTS = {
    "enabled": True,  # camera on when the app opens (remembers the last state)
    # Input: a stable /dev/v4l/by-id path, or "auto" for the first external webcam
    "camera": "auto",
    "capture_width": 1920,
    "capture_height": 1080,
    "fps": 30,
    # Image controls applied to the webcam (v4l2-ctl names)
    "camera_controls": {
        "white_balance_automatic": 1,
        "brightness": 145,
        "contrast": 125,
        "saturation": 108,
        "gain": 15,
        "sharpness": 128,
    },
    # Output
    "output_device": "auto",  # "auto" = the "Smart Camera" loopback device
    "output_width": 1280,
    "output_height": 720,
    "mirror": False,  # flip the output horizontally, like a mirror
    # Framing
    "framing": True,
    "face_size": 0.34,  # face height as a fraction of the output height (bigger = closer)
    "face_position": 0.40,  # vertical position of the face center (0 = top, 1 = bottom)
    "min_zoom": 1.3,  # always zoom at least this much, so there is room to center you
    "max_zoom": 2.4,  # relative to the full camera image
    "follow_time": 0.30,  # seconds for the crop to catch up with you (smaller = faster)
    "zoom_time": 0.45,  # same, for the zoom
    "deadzone": 0.05,  # ignored movement (fraction of the output) so the image doesn't shake
    "zoom_deadzone": 0.12,  # ignored size change (fraction)
    "lost_face_hold": 1.5,  # seconds to keep the framing when the face disappears
    # Blur
    "blur": True,
    "blur_strength": 6,  # 1 to 20
    "only_main_person": True,  # blur everyone except the person whose face is tracked
    "min_face_height": 0.14,  # faces smaller than this (fraction of the camera height) are
    # ignored, so someone far behind you never becomes the main person
    "seg_width": 960,  # resolution of the matting pass
    "seg_height": 540,
}


# Settings each UI tab resets to the recommended values (the defaults above).
SECTIONS = {
    "blur": ("blur", "blur_strength", "only_main_person", "min_face_height"),
    "framing": (
        "framing",
        "face_size",
        "face_position",
        "follow_time",
        "zoom_time",
        "lost_face_hold",
        "deadzone",
        "zoom_deadzone",
        "min_zoom",
        "max_zoom",
    ),
    "image": ("mirror", "camera_controls"),
    "general": ("camera", "output_width", "output_height"),
}


def recommended_controls(controls_info):
    """Recommended image controls for a webcam: the tuned defaults above, for the
    controls this webcam has, clamped to its range."""
    out = {}
    for name, value in DEFAULTS["camera_controls"].items():
        info = controls_info.get(name)
        if info is not None:
            out[name] = min(max(value, info.get("min", value)), info.get("max", value))
    return out


class EngineError(RuntimeError):
    """An error with a stable code the UI translates."""

    def __init__(self, code, detail=""):
        super().__init__(detail or code)
        self.code = code


def log(msg):
    print(time.strftime("%H:%M:%S"), msg, flush=True)


def load_config():
    cfg = copy.deepcopy(DEFAULTS)
    path = CONFIG_PATH
    legacy = os.path.expanduser("~/.config/smartcam/config.json")
    if not os.path.exists(path) and os.path.exists(legacy):
        path = legacy  # settings from the first version
    try:
        with open(path) as f:
            user = json.load(f)
        for k, v in user.items():
            if k not in cfg:
                continue
            if isinstance(v, dict) and isinstance(cfg[k], dict):
                cfg[k].update(v)
            else:
                cfg[k] = v
    except FileNotFoundError:
        pass
    except (json.JSONDecodeError, OSError) as e:
        log(f"invalid config ({e}); using defaults")
    if path != CONFIG_PATH or not os.path.exists(CONFIG_PATH):
        save_config(cfg)
    return cfg


def save_config(cfg):
    os.makedirs(os.path.dirname(CONFIG_PATH), exist_ok=True)
    tmp = CONFIG_PATH + ".tmp"
    with open(tmp, "w") as f:
        json.dump(cfg, f, indent=2)
    os.replace(tmp, CONFIG_PATH)


# ---------------------------------------------------------------- capture


class Capture:
    """Reads BGR frames from the webcam through ffmpeg (decodes MJPEG at 30 fps easily)."""

    def __init__(self, device, w, h, fps):
        self.w, self.h = w, h
        self.size = w * h * 3
        self.cond = threading.Condition()
        self.frame = None
        self.seq = 0
        self.running = True
        self.proc = None
        self.device = device
        self.fps = fps
        self.thread = threading.Thread(target=self._loop, daemon=True)
        self.thread.start()

    def _spawn(self):
        cmd = [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-f",
            "v4l2",
            "-input_format",
            "mjpeg",
            "-video_size",
            f"{self.w}x{self.h}",
            "-framerate",
            str(self.fps),
            "-i",
            self.device,
            "-pix_fmt",
            "bgr24",
            "-f",
            "rawvideo",
            "-",
        ]
        return subprocess.Popen(cmd, stdout=subprocess.PIPE, bufsize=0)

    def _loop(self):
        while self.running:
            self.proc = self._spawn()
            buf = bytearray(self.size)
            view = memoryview(buf)
            while self.running:
                got = 0
                while got < self.size:
                    n = self.proc.stdout.readinto(view[got:])
                    if not n:
                        break
                    got += n
                if got < self.size:
                    break
                frame = np.frombuffer(bytes(buf), np.uint8).reshape(self.h, self.w, 3)
                with self.cond:
                    self.frame = frame
                    self.seq += 1
                    self.cond.notify_all()
            if self.running:
                log("webcam stopped sending frames; reopening in 1 s")
                self.proc.kill()
                self.proc.wait()
                time.sleep(1)

    def get(self, last_seq, timeout=2.0):
        with self.cond:
            self.cond.wait_for(lambda: self.seq != last_seq or not self.running, timeout)
            return self.frame, self.seq

    def stop(self):
        self.running = False
        if self.proc:
            self.proc.kill()
            self.proc.wait()
        self.thread.join(2)


# ---------------------------------------------------------------- models


class Matting:
    """Robust Video Matting: a soft, temporally stable alpha matte of the person.

    The recurrent state stays on the GPU between frames; only the image goes in and
    only the alpha comes back.
    """

    def __init__(self, w, h):
        so = ort.SessionOptions()
        so.log_severity_level = 3
        self.sess = ort.InferenceSession(
            os.path.join(MODELS, "rvm_mobilenetv3_fp32.onnx"),
            so,
            providers=["CUDAExecutionProvider", "CPUExecutionProvider"],
        )
        self.dev = "cuda" if self.sess.get_providers()[0] == "CUDAExecutionProvider" else "cpu"
        self.w, self.h = w, h
        self.ratio = np.array([min(1.0, 288 / h)], np.float32)
        self.io = self.sess.io_binding()
        self.reset()
        log(f"matting runs on {self.sess.get_providers()[0]}")

    def reset(self):
        z = np.zeros((1, 1, 1, 1), np.float32)
        self.rec = [ort.OrtValue.ortvalue_from_numpy(z, self.dev, 0) for _ in range(4)]

    def __call__(self, frame_bgr):
        src = cv2.dnn.blobFromImage(frame_bgr, 1 / 255, (self.w, self.h), swapRB=True)
        io = self.io
        io.bind_cpu_input("src", src)
        io.bind_cpu_input("downsample_ratio", self.ratio)
        for k in range(4):
            io.bind_ortvalue_input(f"r{k + 1}i", self.rec[k])
        io.bind_output("fgr", self.dev)
        io.bind_output("pha", "cpu")
        for k in range(4):
            io.bind_output(f"r{k + 1}o", self.dev)
        self.sess.run_with_iobinding(io)
        outs = io.get_outputs()
        self.rec = outs[2:6]
        return outs[1].numpy()[0, 0]  # float32 alpha (h, w)


class FaceDetector:
    def __init__(self, frame_w, frame_h, det_w=480):
        self.scale = det_w / frame_w
        self.det_w, self.det_h = det_w, round(frame_h * self.scale)
        self.net = cv2.FaceDetectorYN.create(
            os.path.join(MODELS, "face_detection_yunet_2023mar.onnx"),
            "",
            (self.det_w, self.det_h),
            0.6,
            0.3,
            50,
        )

    def __call__(self, frame_bgr):
        small = cv2.resize(frame_bgr, (self.det_w, self.det_h), interpolation=cv2.INTER_LINEAR)
        _, faces = self.net.detect(small)
        if faces is None or len(faces) == 0:
            return []
        s = 1 / self.scale
        return [(f[0] * s, f[1] * s, f[2] * s, f[3] * s, f[14]) for f in faces]


# ---------------------------------------------------------------- framing


def smooth_damp(cur, target, vel, smooth_time, dt):
    """Critically damped spring: eases in and out without overshooting."""
    omega = 2.0 / max(smooth_time, 1e-3)
    x = omega * dt
    exp = 1.0 / (1.0 + x + 0.48 * x * x + 0.235 * x * x * x)
    change = cur - target
    temp = (vel + omega * change) * dt
    vel = (vel - omega * temp) * exp
    return target + (change + temp) * exp, vel


class Framer:
    def __init__(self, cfg, fw, fh, ow, oh):
        self.cfg, self.fw, self.fh = cfg, fw, fh
        self.aspect = ow / oh
        self.full_h = min(fh, fw / self.aspect)
        self._limits()
        full = np.array([fw / 2, fh / 2, self.max_h], np.float64)
        self.cur = full.copy()
        self.vel = np.zeros(3)
        self.goal = full.copy()
        self.face = None  # filtered face (cx, cy, h)
        self.last_seen = -1e9
        self.started = False

    def _limits(self):
        # read every frame, so changes from the UI apply immediately
        self.max_h = self.full_h / max(1.0, self.cfg["min_zoom"])
        self.min_h = min(self.max_h, self.full_h / max(1.0, self.cfg["max_zoom"]))

    def reset(self):
        self.started = False
        self.face = None

    def _desired_from_face(self, cx, cy, h):
        crop_h = np.clip(h / self.cfg["face_size"], self.min_h, self.max_h)
        ccy = cy + (0.5 - self.cfg["face_position"]) * crop_h
        return np.array([cx, ccy, crop_h])

    def update(self, faces, person_box, now, dt):
        cfg = self.cfg
        self._limits()
        if faces:
            x, y, w, h, _ = max(faces, key=lambda f: f[2] * f[3])
            meas = np.array([x + w / 2, y + h / 2, h])
            if self.face is None or now - self.last_seen > 1.0:
                self.face = meas
            else:
                self.face = self.face * 0.4 + meas * 0.6
            self.last_seen = now
            desired = self._desired_from_face(*self.face)
        elif now - self.last_seen < cfg["lost_face_hold"]:
            desired = self.goal
        elif person_box is not None:
            # no face for a while, but you are still there (turned away, leaning down):
            # zoom out and follow the body
            x0, _, x1, _ = person_box
            desired = np.array([(x0 + x1) / 2, self.fh / 2, self.max_h])
        else:
            desired = np.array([self.fw / 2, self.fh / 2, self.max_h])

        if not self.started and faces:
            # first face: frame it at once, no slow zoom at the start
            self.goal, self.cur = desired.copy(), desired.copy()
            self.vel[:] = 0
            self.started = True
        else:
            dz = cfg["deadzone"] * self.goal[2]
            if abs(desired[0] - self.goal[0]) > dz * self.aspect or abs(desired[1] - self.goal[1]) > dz:
                self.goal[0:2] = desired[0:2]
            if abs(desired[2] - self.goal[2]) > cfg["zoom_deadzone"] * self.goal[2]:
                self.goal[2] = desired[2]

        pos, vpos = smooth_damp(self.cur[:2], self.goal[:2], self.vel[:2], cfg["follow_time"], dt)
        size, vsize = smooth_damp(self.cur[2:], self.goal[2:], self.vel[2:], cfg["zoom_time"], dt)
        self.cur = np.concatenate([pos, size])
        self.vel = np.concatenate([vpos, vsize])
        return self.rect()

    def rect(self):
        cx, cy, h = self.cur
        h = float(np.clip(h, self.min_h, self.max_h))
        w = h * self.aspect
        x0 = float(np.clip(cx - w / 2, 0, self.fw - w))
        y0 = float(np.clip(cy - h / 2, 0, self.fh - h))
        return x0, y0, w, h


# ---------------------------------------------------------------- matte


class PersonSelector:
    """Decides who stays sharp: only the silhouette that contains your face.

    - Face detected: the silhouette under the face.
    - Face lost for a moment (head turned): the same silhouette as the previous frame.
    - Nobody matches: everything is blurred (it never falls back to "the largest person").
    Works at half resolution and returns the box in alpha_full coordinates.
    """

    def __init__(self):
        self.prev = None

    def __call__(self, alpha_full, face_pt):
        H, W = alpha_full.shape
        alpha = cv2.resize(alpha_full, (W // 2, H // 2), interpolation=cv2.INTER_AREA)
        solid = (alpha > 0.4).astype(np.uint8)
        core = cv2.erode(solid, None, iterations=2)  # split silhouettes joined by thin edges
        n, labels, stats, _ = cv2.connectedComponentsWithStats(core, connectivity=8)
        best = 0
        if n > 1 and face_pt is not None:
            fx = int(np.clip(face_pt[0] / 2, 0, alpha.shape[1] - 1))
            fy = int(np.clip(face_pt[1] / 2, 0, alpha.shape[0] - 1))
            best = labels[fy, fx]
            if best == 0:
                # face on the edge of the matte: nearest silhouette (up to ~1/5 of the image)
                ys, xs = np.nonzero(core)
                d2 = (xs - fx) ** 2 + (ys - fy) ** 2
                i = int(np.argmin(d2))
                if d2[i] < (alpha.shape[0] / 5) ** 2:
                    best = labels[ys[i], xs[i]]
        elif n > 1 and self.prev is not None:
            ov = np.bincount(labels[self.prev], minlength=n)
            ov[0] = 0
            if ov.max() > 0.3 * max(1, int(self.prev.sum())):
                best = int(np.argmax(ov))
        if best == 0:
            self.prev = None
            return np.zeros_like(alpha_full), None
        keep_lo = labels == best
        self.prev = keep_lo
        keep = cv2.dilate(keep_lo.astype(np.uint8), None, iterations=5)
        keep = cv2.GaussianBlur(keep.astype(np.float32), (0, 0), 1.5)
        keep = cv2.resize(keep, (W, H), interpolation=cv2.INTER_LINEAR)
        x, y, w, h = stats[best, :4] * 2
        return alpha_full * keep, (x, y, x + w, y + h)


def compose(fg, alpha, strength):
    """Halo-free background blur: blurs only the background and normalizes by its weight."""
    oh, ow = fg.shape[:2]
    sw, sh = ow // 8, oh // 8
    fs = cv2.resize(fg, (sw, sh), interpolation=cv2.INTER_AREA).astype(np.float32)
    wb = 1.0 - cv2.resize(alpha, (sw, sh), interpolation=cv2.INTER_AREA)
    sigma = 0.5 + strength * 0.55
    num = cv2.GaussianBlur(fs * wb[..., None], (0, 0), sigma)
    den = cv2.GaussianBlur(wb, (0, 0), sigma)[..., None] + 1e-3
    bg_small = num / den
    # where there is no background nearby, fall back to a plain blur
    plain = cv2.GaussianBlur(fs, (0, 0), sigma)
    mix = np.clip(den * 4, 0, 1)
    bg_small = bg_small * mix + plain * (1 - mix)
    bg = cv2.resize(np.clip(bg_small, 0, 255).astype(np.uint8), (ow, oh), interpolation=cv2.INTER_LINEAR)
    return cv2.blendLinear(fg, bg, alpha, 1.0 - alpha)


# ---------------------------------------------------------------- devices


def _sysfs_name(node):
    try:
        with open(f"/sys/class/video4linux/{node}/name") as f:
            return f.read().strip()
    except OSError:
        return node


def list_cameras():
    """Physical webcams: [(stable path, name)]."""
    cams = []
    for path in sorted(glob.glob("/dev/v4l/by-id/*video-index0")):
        node = os.path.basename(os.path.realpath(path))
        cams.append((path, _sysfs_name(node).split(":")[0].strip()))
    return cams


def find_camera(cfg):
    if cfg["camera"] != "auto":
        if not os.path.exists(cfg["camera"]):
            raise EngineError("camera_missing")
        return cfg["camera"]
    cams = list_cameras()
    if not cams:
        raise EngineError("no_camera")
    external = [c for c in cams if "integrated" not in c[1].lower()]
    return (external or cams)[0][0]


def find_output(cfg):
    if cfg["output_device"] != "auto":
        return cfg["output_device"]
    virtual = []
    nodes = sorted(glob.glob("/sys/class/video4linux/video*"), key=lambda p: int(p.rsplit("video", 1)[1]))
    for node in nodes:
        if "/virtual/" not in os.path.realpath(node):
            continue
        name = _sysfs_name(os.path.basename(node))
        dev = "/dev/" + os.path.basename(node)
        if name in VIRTUAL_CAMERA_NAMES:
            return dev
        if "OBS" not in name:
            virtual.append(dev)
    if not virtual:
        raise EngineError("no_virtual_camera")
    return virtual[0]


def output_name(dev):
    return _sysfs_name(os.path.basename(dev)) if dev else None


def camera_controls_info(dev):
    """Webcam controls: {name: {"type", "min", "max", "step", "default", "value"}}."""
    try:
        out = subprocess.run(
            ["v4l2-ctl", "-d", dev, "-l"], capture_output=True, check=False, text=True, timeout=3
        ).stdout
    except (OSError, subprocess.TimeoutExpired):
        return {}
    info = {}
    for line in out.splitlines():
        m = re.match(r"\s*(\w+) 0x[0-9a-f]+ \((\w+)\)\s*:(.*)", line)
        if m:
            name, typ, rest = m.groups()
            d = {k: int(v) for k, v in re.findall(r"(\w+)=(-?\d+)", rest)}
            d["type"] = typ
            info[name] = d
    return info


def apply_controls(dev, controls):
    if dev and controls:
        arg = ",".join(f"{k}={int(v)}" for k, v in controls.items())
        subprocess.run(["v4l2-ctl", "-d", dev, "-c", arg], capture_output=True, check=False)


class ReaderWatch:
    """Tells whether a program is streaming from the virtual camera.

    v4l2loopback announces it with a private event; just opening or querying the device
    doesn't count. Without the event (older module) it reports a reader all the time, so
    the camera simply stays on.
    """

    EVENT = 0x08000000 + 0x08E00000 + 1  # V4L2_EVENT_PRI_CLIENT_USAGE
    SUBSCRIBE = 0x4020565A  # VIDIOC_SUBSCRIBE_EVENT
    DEQUEUE = 0x80885659  # VIDIOC_DQEVENT
    SEND_INITIAL = 1

    def __init__(self, device, on_change):
        self.active = False
        self.on_change = on_change
        self.closing = threading.Event()
        self.thread = None
        self.fd = os.open(device, os.O_RDWR | os.O_NONBLOCK)
        try:
            sub = struct.pack("8I", self.EVENT, 0, self.SEND_INITIAL, 0, 0, 0, 0, 0)
            fcntl.ioctl(self.fd, self.SUBSCRIBE, sub)
        except OSError as e:
            log(f"v4l2loopback has no reader events ({e}); the camera stays on")
            self.active = True
            return
        self.thread = threading.Thread(target=self._loop, daemon=True)
        self.thread.start()

    def _loop(self):
        poll = select.poll()
        poll.register(self.fd, select.POLLPRI)
        while not self.closing.is_set():
            # only POLLPRI matters; POLLERR is always reported for a non-streaming descriptor
            if not any(mask & select.POLLPRI for _, mask in poll.poll(500)):
                self.closing.wait(0.1)
                continue
            event = bytearray(136)
            try:
                fcntl.ioctl(self.fd, self.DEQUEUE, event)
            except OSError:
                continue
            self.active = struct.unpack_from("I", event, 8)[0] > 0
            self.on_change()

    def close(self):
        self.closing.set()
        if self.thread is not None:
            self.thread.join(2)
        os.close(self.fd)


# ---------------------------------------------------------------- engine

# seconds the webcam stays on after its last use, so a call app that reopens the camera
# (changing resolution, leaving the lobby) doesn't make it blink
IDLE_GRACE = 3.0


class Engine:
    """Keeps the virtual camera available and opens the webcam only while it's used:
    a program is reading the virtual camera, or the preview is on screen.

    `cfg` is shared with the UI bridge: blur and framing read it every frame, so a
    changed setting applies immediately. Camera and resolution need restart().
    """

    def __init__(self, cfg):
        self.cfg = cfg
        self.thread = None
        self.stop_ev = threading.Event()
        self.state = "off"  # off | idle | starting | on | waiting | error
        self.error = None  # error code while state == "error"
        self.detail = ""
        self.stats = {"fps": 0.0, "face": False, "zoom": 1.0}
        self.camera_dev = None
        self.in_use = False  # a program is reading the virtual camera
        self.preview = False  # the preview is on screen
        self.wake = threading.Event()
        self.preview_cond = threading.Condition()
        self.preview_frame = None
        self.preview_seq = 0
        self._matting = None
        self._mlock = threading.Lock()

    @property
    def running(self):
        return self.thread is not None and self.thread.is_alive()

    def start(self):
        if self.running:
            return
        self.stop_ev = threading.Event()
        self.state, self.error, self.detail = "starting", None, ""
        self.thread = threading.Thread(target=self._run, args=(self.stop_ev,), daemon=True)
        self.thread.start()

    def stop(self):
        self.stop_ev.set()
        self.wake.set()
        if self.thread is not None:
            self.thread.join(5)
        self.thread = None
        self.state, self.error, self.detail = "off", None, ""

    def set_preview(self, on):
        self.preview = on
        self.wake.set()

    def next_preview(self, last_seq, timeout=0.5):
        """Waits for a frame newer than last_seq; returns (frame or None, seq)."""
        with self.preview_cond:
            self.preview_cond.wait_for(lambda: self.preview_seq != last_seq, timeout)
            if self.preview_seq == last_seq:
                return None, last_seq
            return self.preview_frame, self.preview_seq

    def _wanted(self):
        return self.in_use or self.preview

    def set_controls(self):
        dev = self.camera_dev
        if dev is None:
            try:
                dev = find_camera(self.cfg)
            except EngineError:
                return
        threading.Thread(
            target=apply_controls, args=(dev, dict(self.cfg["camera_controls"])), daemon=True
        ).start()

    def matting(self):
        with self._mlock:
            if self._matting is None:
                self._matting = Matting(self.cfg["seg_width"], self.cfg["seg_height"])
            return self._matting

    def _run(self, stop):
        try:
            self._loop(stop)
            self.state = "off"
        except EngineError as e:
            log(f"error: {e.code} {e}")
            self.state, self.error, self.detail = "error", e.code, str(e)
        except Exception as e:  # noqa: BLE001 - any failure is shown in the UI
            log("error:\n" + traceback.format_exc())
            self.state, self.error, self.detail = "error", "unexpected", str(e) or type(e).__name__
        finally:
            stop.set()
            self.camera_dev = None

    def _loop(self, stop):
        cfg = self.cfg
        out_dev = find_output(cfg)
        ow, oh, fps = cfg["output_width"], cfg["output_height"], cfg["fps"]
        # shown to call apps while the webcam warms up, never a camera image
        blank = np.full((oh, ow, 3), 16, np.uint8)
        try:
            vcam = pyvirtualcam.Camera(ow, oh, fps, device=out_dev, fmt=pyvirtualcam.PixelFormat.BGR)
        except RuntimeError as e:
            raise EngineError("virtual_camera_busy", str(e)) from e
        with vcam:
            vcam.send(blank)  # call apps only list the device once something was written to it
            watch = ReaderWatch(out_dev, self.wake.set)

            def update_use():
                self.in_use = watch.active

            try:
                while not stop.is_set():
                    update_use()
                    if not self._wanted():
                        self.state, self.error, self.detail = "idle", None, ""
                        self.stats = {"fps": 0.0, "face": False, "zoom": 1.0}
                        self.wake.wait(1.0)
                        self.wake.clear()
                        continue
                    self.state, self.error, self.detail = "starting", None, ""
                    try:
                        self._session(stop, vcam, blank, update_use)
                    except EngineError as e:
                        log(f"error: {e.code} {e}")
                        self.state, self.error, self.detail = "error", e.code, str(e)
                        stop.wait(3)  # still wanted: try again
                    finally:
                        self.camera_dev = None
                        # push the last camera frames out of the device's buffers
                        for _ in range(16):
                            vcam.send(blank)
            finally:
                watch.close()
                self.in_use = False

    def _session(self, stop, vcam, blank, update_use):
        """Runs the webcam until it's no longer wanted."""
        cfg = self.cfg
        dev = find_camera(cfg)
        fw, fh, fps = cfg["capture_width"], cfg["capture_height"], cfg["fps"]
        ow, oh = cfg["output_width"], cfg["output_height"]
        seg_scale = cfg["seg_width"] / fw
        log(f"webcam on: {os.path.basename(dev)} {fw}x{fh}@{fps} -> {vcam.device} {ow}x{oh}")
        self.camera_dev = dev
        end = threading.Event()

        # load the matting model before opening the camera: no frame leaves unblurred
        if cfg["blur"]:
            self.matting().reset()
        faces_det = FaceDetector(fw, fh)
        framer = Framer(cfg, fw, fh, ow, oh)
        selector = PersonSelector()
        pool = ThreadPoolExecutor(1)
        cap = Capture(dev, fw, fh, fps)

        # Stage 1 (thread): matte + faces of frame N while stage 2 composes frame N-1.
        # Frame and matte travel together, so the matte never lags behind the image.
        slot = {"item": None}
        slot_cond = threading.Condition()
        analyze_ms = [0.0]

        def analyzer():
            seq = 0
            controls_done = False
            blur_on = cfg["blur"]
            while not end.is_set():
                frame, new_seq = cap.get(seq, 0.5)
                if frame is None or new_seq == seq:
                    continue  # the webcam stalled: never repeat an old frame
                seq = new_seq
                if not controls_done:
                    apply_controls(dev, cfg["camera_controls"])
                    controls_done = True
                t = time.monotonic()
                want_blur = cfg["blur"]
                if want_blur and not blur_on:
                    self.matting().reset()  # clean recurrent state when blur is turned back on
                    selector.prev = None
                blur_on = want_blur
                fut = pool.submit(faces_det, frame)
                alpha = self.matting()(frame) if want_blur else None
                min_face = cfg["min_face_height"] * fh
                faces = [f for f in fut.result() if f[3] >= min_face]
                person_box = None
                if alpha is not None:
                    if cfg["only_main_person"]:
                        fpt = None
                        if faces:
                            x, y, w, h, _ = max(faces, key=lambda f: f[2] * f[3])
                            fpt = ((x + w / 2) * seg_scale, (y + h / 2) * seg_scale)
                        alpha, box = selector(alpha, fpt)
                        if box is not None:
                            person_box = tuple(v / seg_scale for v in box)
                    # harden the edge a little so no background "ghost" is left
                    alpha = np.clip((alpha - 0.05) * (1 / 0.9), 0, 1)
                analyze_ms[0] = analyze_ms[0] * 0.9 + 100 * (time.monotonic() - t)
                with slot_cond:
                    slot["item"] = (frame, alpha, faces, person_box, t)
                    slot_cond.notify()

        worker = threading.Thread(target=analyzer, daemon=True)
        try:
            worker.start()
            last_t = last_frame = last_wanted = time.monotonic()
            stats_t, nframes, tsum = last_t, 0, 0.0
            ch = fh
            while not stop.is_set():
                with slot_cond:
                    slot_cond.wait_for(lambda: slot["item"] is not None or stop.is_set(), 0.5)
                    item, slot["item"] = slot["item"], None
                now = time.monotonic()
                update_use()
                if self._wanted():
                    last_wanted = now
                elif now - last_wanted > IDLE_GRACE:
                    break
                if item is None:
                    if self.state != "on" or now - last_frame > 1:
                        vcam.send(blank)  # keeps call apps from timing out
                    if now - last_frame > 4:
                        self.state = "waiting"
                    continue
                last_frame = now
                frame, alpha, faces, person_box, t_cap = item
                t0 = now
                dt, last_t = min(t0 - last_t, 0.2), t0

                if cfg["framing"]:
                    x0, y0, cw, ch = framer.update(faces, person_box, t_cap, dt)
                else:
                    framer.reset()
                    x0, y0, cw, ch = 0.0, 0.0, float(fw), float(fh)
                s = ow / cw
                m = np.float32([[s, 0, -x0 * s], [0, s, -y0 * s]])
                out = cv2.warpAffine(
                    frame, m, (ow, oh), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE
                )
                if alpha is not None:
                    ma = np.float32([[s / seg_scale, 0, -x0 * s], [0, s / seg_scale, -y0 * s]])
                    a = cv2.warpAffine(
                        alpha, ma, (ow, oh), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE
                    )
                    out = compose(out, a, cfg["blur_strength"])
                if cfg["mirror"]:
                    out = cv2.flip(out, 1)
                vcam.send(out)
                if self.preview:
                    with self.preview_cond:
                        self.preview_frame = out
                        self.preview_seq += 1
                        self.preview_cond.notify_all()
                self.state = "on"

                nframes += 1
                tsum += time.monotonic() - t0
                if t0 - stats_t >= 1:
                    fps_now = nframes / (t0 - stats_t)
                    self.stats = {
                        "fps": round(fps_now, 1),
                        "face": bool(faces),
                        "zoom": round(fh / ch, 2),
                    }
                    if int(t0) % 10 == 0:
                        log(
                            f"{fps_now:.1f} fps | analysis {analyze_ms[0]:.1f} ms, "
                            f"compose {1000 * tsum / max(nframes, 1):.1f} ms | "
                            f"face={'yes' if faces else 'no'}, zoom={fh / ch:.2f}x"
                        )
                    stats_t, nframes, tsum = t0, 0, 0.0
        finally:
            end.set()
            cap.stop()
            if worker.is_alive():
                worker.join(2)
            pool.shutdown(wait=False)
            log("webcam off")
