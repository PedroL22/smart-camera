import { useCallback, useEffect, useState } from "react";
import type { Config, ConfigPatch, Info, Look, Status } from "../../../shared/types";
import { applyLook } from "@/lib/look";

const api = window.smartCamera;

export interface EngineView {
  config: Config | null;
  info: Info | null;
  status: Status | null;
  engineAlive: boolean;
  autostart: boolean;
  look: Look;
}

/** Live engine state from the main process, with optimistic config updates. */
export function useEngine() {
  const [view, setView] = useState<EngineView>({
    config: null,
    info: null,
    status: null,
    engineAlive: true,
    autostart: false,
    look: api.boot.look,
  });

  useEffect(() => {
    const off = api.onEvent((event) => {
      setView((v) => {
        switch (event.type) {
          case "config":
            return { ...v, config: event.config };
          case "info": {
            const { type: _type, ...info } = event;
            return { ...v, info };
          }
          case "status": {
            const { type: _type, ...status } = event;
            return { ...v, status };
          }
          case "engine-alive":
            return { ...v, engineAlive: event.alive };
          case "autostart":
            return { ...v, autostart: event.enabled };
          case "look":
            applyLook(event.look);
            return { ...v, look: event.look };
        }
      });
    });
    void api.snapshot().then((s) => setView((v) => ({ ...v, ...s })));
    api.send({ type: "refresh" });
    return off;
  }, []);

  const set = useCallback((patch: ConfigPatch) => {
    setView((v) => {
      if (!v.config) return v;
      const { camera_controls: controls, ...rest } = patch;
      const merged = { ...v.config.camera_controls };
      for (const [k, value] of Object.entries(controls ?? {})) {
        if (value === null) delete merged[k];
        else merged[k] = value;
      }
      return { ...v, config: { ...v.config, ...rest, camera_controls: merged } };
    });
    api.send({ type: "set", patch });
  }, []);

  const setAutostart = useCallback(async (enabled: boolean) => {
    const now = await api.setAutostart(enabled);
    setView((v) => ({ ...v, autostart: now }));
  }, []);

  return { ...view, set, setAutostart };
}
