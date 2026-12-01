import type { Status } from "../../../shared/types";
import { fmt, t } from "./i18n";

export function statusText(status: Status | null, deviceName: string | null): string {
  if (!status) return t.stateStarting;
  switch (status.state) {
    case "error": {
      const text = t[`error_${status.error ?? "unexpected"}`] ?? t.error_unexpected;
      return fmt(text, { detail: status.detail });
    }
    case "waiting":
      return t.stateWaiting;
    case "starting":
      return t.stateStarting;
    case "on":
      return status.inUse ? fmt(t.stateOn, { name: deviceName ?? t.appName }) : t.statePreview;
    case "idle":
      return t.stateIdle;
    case "off":
      return t.stateOff;
  }
}
