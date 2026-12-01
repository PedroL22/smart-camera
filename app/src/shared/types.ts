// Contract between the engine (engine/server.py), the main process and the UI.

import type { Language } from "./i18n";

export type EngineState = "off" | "idle" | "starting" | "on" | "waiting" | "error";

export interface Config {
  enabled: boolean;
  camera: string;
  output_width: number;
  output_height: number;
  mirror: boolean;
  framing: boolean;
  face_size: number;
  face_position: number;
  min_zoom: number;
  max_zoom: number;
  follow_time: number;
  zoom_time: number;
  deadzone: number;
  zoom_deadzone: number;
  lost_face_hold: number;
  blur: boolean;
  blur_strength: number;
  only_main_person: boolean;
  min_face_height: number;
  camera_controls: Record<string, number>;
}

export type ConfigPatch = Partial<Omit<Config, "camera_controls">> & {
  camera_controls?: Record<string, number | null>;
};

export interface CameraControl {
  type: string;
  min?: number;
  max?: number;
  step?: number;
  default?: number;
  value?: number;
}

export interface Info {
  cameras: { path: string; name: string }[];
  controls: Record<string, CameraControl>;
  output: string | null;
  outputName: string | null;
  /** recommended value of every setting, for this webcam */
  recommended: Config;
}

export type ErrorCode =
  | "no_camera"
  | "camera_missing"
  | "no_virtual_camera"
  | "virtual_camera_busy"
  | "unexpected";

export interface Status {
  state: EngineState;
  error: ErrorCode | null;
  detail: string;
  running: boolean;
  /** a program is reading the virtual camera */
  inUse: boolean;
  fps: number;
  face: boolean;
  zoom: number;
}

export type EngineMessage =
  | { type: "config"; config: Config }
  | ({ type: "info" } & Info)
  | ({ type: "status" } & Status);

export type ResetSection = "blur" | "framing" | "image" | "general" | "all";

export const THEMES = ["system", "light", "dark"] as const;
export type ThemePref = (typeof THEMES)[number];

export function isThemePref(value: unknown): value is ThemePref {
  return THEMES.some((theme) => theme === value);
}

export interface Look {
  theme: ThemePref;
  dark: boolean;
  /** desktop accent color as "r g b" (0–255), or null to use the default */
  accent: string | null;
}

export type AppEvent =
  | EngineMessage
  | { type: "engine-alive"; alive: boolean }
  | { type: "autostart"; enabled: boolean }
  | { type: "look"; look: Look };

export interface Snapshot {
  config: Config | null;
  info: Info | null;
  status: Status | null;
  engineAlive: boolean;
  autostart: boolean;
}

/** Read synchronously by the preload, so the first paint has the right language and colors. */
export interface Boot {
  language: Language;
  look: Look;
}

export type EngineCommand =
  | { type: "set"; patch: ConfigPatch }
  | { type: "reset"; section: ResetSection }
  | { type: "preview"; on: boolean }
  | { type: "refresh" }
  | { type: "quit" };

export interface SmartCameraApi {
  boot: Boot;
  snapshot(): Promise<Snapshot>;
  setTheme(theme: ThemePref): void;
  send(command: EngineCommand): void;
  setAutostart(enabled: boolean): Promise<boolean>;
  quit(): void;
  /** asks for preview frames; the webcam turns on while they are wanted */
  setPreview(on: boolean): void;
  /** JPEG frames, only while the preview is on */
  onPreview(listener: (jpeg: Uint8Array<ArrayBuffer>) => void): () => void;
  onEvent(listener: (event: AppEvent) => void): () => void;
}
