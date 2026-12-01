import { useEffect, useState } from "react";

const RETRY_MS = 500;
const ATTEMPTS = 40;

/**
 * Opens our own virtual camera with getUserMedia, exactly as a call app would.
 * The device only shows up while the engine writes to it, so this retries for a while.
 */
export function usePreview(active: boolean, deviceName: string | null): MediaStream | null {
  const [stream, setStream] = useState<MediaStream | null>(null);

  useEffect(() => {
    if (!active || !deviceName) return;
    const run = { cancelled: false, stream: null as MediaStream | null, timer: 0 };

    const tryOpen = async (attempt: number) => {
      if (run.cancelled || attempt >= ATTEMPTS) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      const device = devices.find((d) => d.kind === "videoinput" && d.label.includes(deviceName));
      try {
        if (!device) throw new Error("not listed yet");
        const s = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            deviceId: { exact: device.deviceId },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30 },
          },
        });
        if (run.cancelled) {
          for (const track of s.getTracks()) track.stop();
          return;
        }
        run.stream = s;
        // the engine restarted (new resolution, other webcam): open it again
        s.getVideoTracks()[0]?.addEventListener("ended", () => {
          run.stream = null;
          setStream(null);
          void tryOpen(0);
        });
        setStream(s);
      } catch {
        run.timer = window.setTimeout(() => void tryOpen(attempt + 1), RETRY_MS);
      }
    };
    void tryOpen(0);

    return () => {
      run.cancelled = true;
      window.clearTimeout(run.timer);
      for (const track of run.stream?.getTracks() ?? []) track.stop();
      setStream(null);
    };
  }, [active, deviceName]);

  return stream;
}
