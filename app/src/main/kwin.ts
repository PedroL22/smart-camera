// Whether KWin has our window minimized.
//
// Wayland doesn't tell a client that it was minimized, so Electron only knows about its own
// minimize() calls and the preview would keep the webcam on behind a minimized window.
// KWin does know. On other desktops this finds nothing and stops asking.

import { execFile } from "node:child_process";

const POLL_MS = 2000;
const ATTEMPTS = 5;

function call(path: string, method: string, arg: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      "gdbus",
      [
        "call",
        "--session",
        "--dest",
        "org.kde.KWin",
        "--object-path",
        path,
        "--method",
        method,
        arg,
      ],
      { timeout: 2000, maxBuffer: 16 * 1024 * 1024 }, // the window search returns icon pixels
      (err, stdout) => resolve(err ? null : stdout),
    );
  });
}

const windowInfo = (id: string) => call("/KWin", "org.kde.KWin.getWindowInfo", id);

async function findWindow(title: string): Promise<string | null> {
  const found = await call("/WindowsRunner", "org.kde.krunner1.Match", title);
  const ids = [...new Set(found?.match(/\{[0-9a-f]{8}-[0-9a-f-]{27}\}/g))];
  const infos = await Promise.all(ids.map(windowInfo));
  const ours = infos.findIndex((info) => info?.includes(`'pid': <${process.pid}>`));
  return ids[ours] ?? null;
}

/** Calls `onChange` with the window's minimized state until the returned function is called. */
export function watchMinimized(title: string, onChange: (minimized: boolean) => void): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let id: string | null = null;
  let failures = 0;

  const poll = async () => {
    id ??= await findWindow(title);
    const info = id === null ? null : await windowInfo(id);
    const minimized = info?.match(/'minimized': <(true|false)>/)?.[1];
    if (stopped) return;
    if (minimized === undefined) {
      id = null;
      failures += 1;
      if (failures >= ATTEMPTS) {
        onChange(false);
        return;
      }
    } else {
      failures = 0;
      onChange(minimized === "true");
    }
    timer = setTimeout(() => void poll(), POLL_MS);
  };
  timer = setTimeout(() => void poll(), POLL_MS);

  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
