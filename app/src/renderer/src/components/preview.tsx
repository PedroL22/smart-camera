import { CameraOff, LoaderCircle, TriangleAlert } from "lucide-react";
import { useCallback } from "react";
import type { Status } from "../../../shared/types";
import { usePreview } from "@/hooks/use-preview";
import { t } from "@/lib/i18n";
import { statusText } from "@/lib/status";

interface PreviewProps {
  status: Status | null;
  enabled: boolean;
  engineAlive: boolean;
  deviceName: string | null;
}

export function Preview({ status, enabled, engineAlive, deviceName }: PreviewProps) {
  const live = enabled && engineAlive && status?.state === "on";
  const stream = usePreview(live, deviceName);
  const attach = useCallback(
    (video: HTMLVideoElement | null) => {
      if (video && video.srcObject !== stream) video.srcObject = stream;
    },
    [stream],
  );

  let overlay: { icon: React.ReactNode; title: string; hint?: string } | null = null;
  if (!engineAlive) {
    overlay = { icon: <LoaderCircle className="size-8 animate-spin" />, title: t.engineDown };
  } else if (status?.state === "error") {
    overlay = {
      icon: <TriangleAlert className="size-8 text-destructive" />,
      title: statusText(status, deviceName),
    };
  } else if (!enabled || !status || status.state === "off") {
    overlay = {
      icon: <CameraOff className="size-8" />,
      title: t.previewOff,
      hint: t.previewOffHint,
    };
  } else if (status.state !== "on") {
    overlay = {
      icon: <LoaderCircle className="size-8 animate-spin" />,
      title: statusText(status, deviceName),
    };
  } else if (!stream) {
    overlay = {
      icon: <LoaderCircle className="size-8 animate-spin" />,
      title: t.previewConnecting,
    };
  }

  return (
    <div className="relative flex min-h-0 flex-1 items-center justify-center [container-type:size]">
      <div className="relative aspect-video w-[min(100cqw,calc(100cqh*16/9))] overflow-hidden rounded-2xl bg-black shadow-lg ring-1 ring-border">
        <video
          ref={attach}
          autoPlay
          muted
          playsInline
          className="size-full object-cover"
          style={{ visibility: overlay ? "hidden" : "visible" }}
        />
        {overlay && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-neutral-950 px-10 text-center text-neutral-300">
            {overlay.icon}
            <p className="text-base font-medium text-balance">{overlay.title}</p>
            {overlay.hint && <p className="text-sm text-neutral-500">{overlay.hint}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
