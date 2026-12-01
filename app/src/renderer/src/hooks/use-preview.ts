import { type RefObject, useEffect, useRef, useState } from "react";

const api = window.smartCamera;

/**
 * Draws the engine's preview frames on a canvas. They come straight from the engine, not from
 * the virtual camera: v4l2loopback serves a single reader, and that has to be the call app.
 * Asking for frames turns the webcam on, so it only happens while the page is visible.
 */
export function usePreview(active: boolean): [RefObject<HTMLCanvasElement | null>, boolean] {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hasFrame, setHasFrame] = useState(false);

  useEffect(() => {
    if (!active) return;
    let decoding = false;
    let closed = false;

    const draw = async (jpeg: Uint8Array<ArrayBuffer>) => {
      if (decoding) return; // drop frames instead of falling behind
      decoding = true;
      try {
        const bitmap = await createImageBitmap(new Blob([jpeg], { type: "image/jpeg" }));
        const el = canvas.current;
        if (el && !closed) {
          if (el.width !== bitmap.width) el.width = bitmap.width;
          if (el.height !== bitmap.height) el.height = bitmap.height;
          el.getContext("2d")?.drawImage(bitmap, 0, 0);
          setHasFrame(true);
        }
        bitmap.close();
      } finally {
        decoding = false;
      }
    };
    const off = api.onPreview((jpeg) => void draw(jpeg));

    const update = () => {
      const visible = document.visibilityState === "visible";
      api.setPreview(visible);
      if (!visible) setHasFrame(false);
    };
    update();
    document.addEventListener("visibilitychange", update);

    return () => {
      closed = true;
      off();
      document.removeEventListener("visibilitychange", update);
      api.setPreview(false);
      setHasFrame(false);
    };
  }, [active]);

  return [canvas, hasFrame];
}
