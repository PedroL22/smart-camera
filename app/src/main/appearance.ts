// Desktop appearance from the XDG Settings portal (org.freedesktop.appearance).
//
// Chromium decides "dark" from the GTK theme name, so on KDE with the "Breeze" GTK theme it
// reports light even when the desktop is dark. The portal has the real answer (and the accent
// color), and it announces changes, so we read it directly.

import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";

export interface Appearance {
  /** null when the desktop has no preference (or no portal) */
  dark: boolean | null;
  /** sRGB, 0–1 */
  accent: [number, number, number] | null;
}

const PORTAL = [
  "--session",
  "--dest",
  "org.freedesktop.portal.Desktop",
  "--object-path",
  "/org/freedesktop/portal/desktop",
];

function readSetting(key: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      "gdbus",
      [
        "call",
        ...PORTAL,
        "--method",
        "org.freedesktop.portal.Settings.ReadOne",
        "org.freedesktop.appearance",
        key,
      ],
      { timeout: 2000 },
      (err, stdout) => resolve(err ? null : stdout),
    );
  });
}

export async function readAppearance(): Promise<Appearance> {
  const [scheme, accent] = await Promise.all([
    readSetting("color-scheme"),
    readSetting("accent-color"),
  ]);
  const s = scheme?.match(/uint32 (\d)/)?.[1];
  const a = accent?.match(/\(([\d.e-]+), ([\d.e-]+), ([\d.e-]+)\)/);
  const rgb = a ? ([Number(a[1]), Number(a[2]), Number(a[3])] as [number, number, number]) : null;
  const valid = rgb?.every((v) => v >= 0 && v <= 1) ?? false;
  return {
    dark: s === "1" ? true : s === "2" ? false : null,
    accent: valid ? rgb : null,
  };
}

/** Calls `onChange` whenever the desktop's appearance changes. Returns a stop function. */
export function watchAppearance(onChange: (a: Appearance) => void): () => void {
  let proc: ChildProcess | null = null;
  let stopped = false;

  const start = () => {
    proc = spawn("gdbus", ["monitor", ...PORTAL], { stdio: ["ignore", "pipe", "ignore"] });
    proc.on("error", () => {});
    if (proc.stdout) {
      createInterface({ input: proc.stdout }).on("line", (line) => {
        if (line.includes("SettingChanged") && line.includes("org.freedesktop.appearance")) {
          void readAppearance().then(onChange);
        }
      });
    }
    proc.on("exit", () => {
      if (!stopped) setTimeout(start, 5000);
    });
  };
  start();
  return () => {
    stopped = true;
    proc?.kill();
  };
}
