import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { AppEvent, Boot, SmartCameraApi } from "../shared/types";

const boot: Boot = ipcRenderer.sendSync("boot");

const api: SmartCameraApi = {
  boot,
  snapshot: () => ipcRenderer.invoke("snapshot"),
  setTheme: (theme) => ipcRenderer.send("theme:set", theme),
  send: (command) => ipcRenderer.send("engine:send", command),
  setAutostart: (enabled) => ipcRenderer.invoke("autostart:set", enabled),
  quit: () => ipcRenderer.send("app:quit"),
  onEvent(listener) {
    const handler = (_event: IpcRendererEvent, payload: AppEvent) => listener(payload);
    ipcRenderer.on("event", handler);
    return () => ipcRenderer.off("event", handler);
  },
};

contextBridge.exposeInMainWorld("smartCamera", api);
