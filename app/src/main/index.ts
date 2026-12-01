import { type ChildProcess, spawn } from "node:child_process";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  session,
  Tray,
} from "electron";
import { type Language, pickLanguage, type Strings, strings } from "../shared/i18n";
import {
  type AppEvent,
  type Boot,
  type Config,
  type EngineCommand,
  type EngineMessage,
  type Info,
  isThemePref,
  type Look,
  type Snapshot,
  type Status,
  type ThemePref,
} from "../shared/types";
import { type Appearance, readAppearance, watchAppearance } from "./appearance";
import { watchMinimized } from "./kwin";

// ---------------------------------------------------------------- paths

const HOME = homedir();
const APP_ROOT = resolve(import.meta.dirname, "../..");
const ENGINE_DIR = process.env.SMART_CAMERA_ENGINE ?? resolve(APP_ROOT, "../engine");
const PYTHON = join(ENGINE_DIR, ".venv/bin/python");
const CONFIG_DIR = join(process.env.XDG_CONFIG_HOME ?? join(HOME, ".config"), "smart-camera");
const UI_FILE = join(CONFIG_DIR, "ui.json");
const STATE_DIR = join(process.env.XDG_STATE_HOME ?? join(HOME, ".local/state"), "smart-camera");
const AUTOSTART = join(HOME, ".config/autostart/smart-camera.desktop");
const LAUNCHER = join(HOME, ".local/bin/smart-camera");
const RESOURCES = join(APP_ROOT, "resources");

app.setName("smart-camera");
app.setPath("userData", join(CONFIG_DIR, "electron"));
app.setDesktopName("smart-camera.desktop");

// ---------------------------------------------------------------- commands

const COMMANDS = ["show", "background", "toggle", "on", "off", "quit"] as const;
type Command = (typeof COMMANDS)[number] | `capture:${string}`;

function isCommand(value: unknown): value is Command {
  return (
    COMMANDS.some((c) => c === value) || (typeof value === "string" && value.startsWith("capture:"))
  );
}

function parseCommand(argv: readonly string[]): Command {
  for (const raw of argv) {
    const arg = raw.replace(/^--/, "");
    if (arg.startsWith("capture=")) return `capture:${arg.slice("capture=".length)}`;
    if (isCommand(arg)) return arg;
  }
  return "show";
}

const firstCommand = parseCommand(process.argv.slice(1));
if (!app.requestSingleInstanceLock({ command: firstCommand })) {
  app.exit(0);
}

// ---------------------------------------------------------------- language and look

// set once the app is ready (the system locale isn't available before)
let language: Language = "en";
let t: Strings = strings(language);

function loadTheme(): ThemePref {
  try {
    const v: unknown = JSON.parse(readFileSync(UI_FILE, "utf8")).theme;
    if (isThemePref(v)) return v;
  } catch {
    // first run
  }
  return "system";
}

let themePref = loadTheme();
let appearance: Appearance = { dark: null, accent: null };
let stopWatchingAppearance: (() => void) | null = null;
const gtkDark = nativeTheme.shouldUseDarkColors; // Chromium's guess, before we override it

function currentLook(): Look {
  const dark = themePref === "system" ? (appearance.dark ?? gtkDark) : themePref === "dark";
  const accent = appearance.accent?.map((v) => Math.round(v * 255)).join(" ") ?? null;
  return { theme: themePref, dark, accent };
}

function applyLook(): void {
  const look = currentLook();
  // drives prefers-color-scheme in the page and the GTK bits Electron draws
  nativeTheme.themeSource = look.dark ? "dark" : "light";
  broadcast({ type: "look", look });
  updateTray();
}

// ---------------------------------------------------------------- engine

/** Forwards the engine's preview frames (4-byte big-endian length + JPEG) to the window. */
function readFrames(stream: Readable): void {
  let pending = Buffer.alloc(0);
  stream.on("error", () => {});
  stream.on("data", (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 4) {
      const end = 4 + pending.readUInt32BE(0);
      if (pending.length < end) return;
      if (previewOn) win?.webContents.send("preview", pending.subarray(4, end));
      pending = pending.subarray(end);
    }
  });
}

class Engine {
  proc: ChildProcess | null = null;
  config: Config | null = null;
  info: Info | null = null;
  status: Status | null = null;
  alive = false;
  private stopping = false;
  private failures = 0;
  private healthyTimer: NodeJS.Timeout | null = null;

  start(): void {
    mkdirSync(STATE_DIR, { recursive: true });
    const log = createWriteStream(join(STATE_DIR, "engine.log"), { flags: "a" });
    const proc = spawn(PYTHON, ["-I", join(ENGINE_DIR, "server.py")], {
      stdio: ["pipe", "pipe", "pipe", "pipe"], // 3 carries the preview frames
      env: { ...process.env, SMART_CAMERA_PREVIEW_FD: "3" },
    });
    this.proc = proc;
    proc.stdin.on("error", () => {}); // the exit handler deals with a dead engine
    proc.stderr.pipe(log);
    const frames = proc.stdio[3];
    if (frames instanceof Readable) readFrames(frames);
    proc.on("error", (err) => log.write(`could not start the engine: ${err.message}\n`));
    createInterface({ input: proc.stdout }).on("line", (line) => this.onLine(line));
    proc.on("exit", (code) => {
      this.proc = null;
      this.setAlive(false);
      if (this.stopping) return;
      log.write(`engine exited with code ${code}\n`);
      this.failures += 1;
      setTimeout(() => this.start(), Math.min(30_000, 1000 * 2 ** this.failures));
    });
    this.setAlive(true);
    this.send({ type: "preview", on: previewOn });
    // a run that lasts a minute resets the backoff
    if (this.healthyTimer) clearTimeout(this.healthyTimer);
    this.healthyTimer = setTimeout(() => (this.failures = 0), 60_000);
  }

  private setAlive(alive: boolean): void {
    this.alive = alive;
    broadcast({ type: "engine-alive", alive });
  }

  private onLine(line: string): void {
    let msg: EngineMessage;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.type === "config") {
      this.config = msg.config;
      updateTray();
    } else if (msg.type === "info") {
      const { type: _type, ...info } = msg;
      this.info = info;
    } else if (msg.type === "status") {
      const { type: _type, ...status } = msg;
      const before = this.status;
      this.status = status;
      if (status.state === "error" && before?.state !== "error") notifyError(status);
    }
    broadcast(msg);
  }

  send(command: EngineCommand): void {
    this.proc?.stdin?.write(`${JSON.stringify(command)}\n`);
  }

  setEnabled(enabled: boolean): void {
    if (this.config) this.config = { ...this.config, enabled };
    this.send({ type: "set", patch: { enabled } });
    updateTray();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    const proc = this.proc;
    if (!proc) return;
    const exited = new Promise<void>((done) => proc.once("exit", () => done()));
    this.send({ type: "quit" });
    const timeout = new Promise<void>((done) => setTimeout(done, 6000));
    await Promise.race([exited, timeout]);
    if (this.proc) proc.kill("SIGKILL");
  }
}

const engine = new Engine();

function notifyError(status: Status): void {
  if (win?.isVisible() || !Notification.isSupported()) return;
  const key = `error_${status.error ?? "unexpected"}` as keyof Strings;
  const body = (t[key] ?? t.error_unexpected).replace("{detail}", status.detail);
  new Notification({ title: t.appName, body, icon: join(RESOURCES, "icon.png") }).show();
}

// ---------------------------------------------------------------- window

let win: BrowserWindow | null = null;
let quitting = false;

function broadcast(event: AppEvent): void {
  win?.webContents.send("event", event);
}

// The webcam runs while the preview is wanted, so this must go off whenever nobody can see it.
let pageWantsPreview = false;
let previewOn = false;
let kwinMinimized = false;
let stopWatchingMinimized: (() => void) | null = null;

function updatePreview(): void {
  const on =
    pageWantsPreview && win !== null && win.isVisible() && !win.isMinimized() && !kwinMinimized;
  if (on === previewOn) return;
  previewOn = on;
  engine.send({ type: "preview", on });
}

function showWindow(): BrowserWindow {
  // a Wayland client can't unminimize itself, so build the window again
  if (kwinMinimized) win?.destroy();
  if (win) {
    win.show();
    win.focus();
    return win;
  }
  const look = currentLook();
  win = new BrowserWindow({
    width: 1280,
    height: 780,
    minWidth: 980,
    minHeight: 620,
    show: false,
    title: t.appName,
    icon: join(RESOURCES, "icon.png"),
    backgroundColor: look.dark ? "#1f1f1f" : "#fafafa",
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      sandbox: true,
      contextIsolation: true,
    },
  });
  win.setMenu(null);
  win.once("ready-to-show", () => win?.show());
  // the window is rebuilt on demand, so a hidden app costs no renderer
  win.on("close", () => {
    if (!quitting && !trayHintShown()) showTrayHint();
  });
  stopWatchingMinimized = watchMinimized(t.appName, (minimized) => {
    kwinMinimized = minimized;
    updatePreview();
  });
  win.on("closed", () => {
    win = null;
    stopWatchingMinimized?.();
    kwinMinimized = false;
    pageWantsPreview = false;
    updatePreview();
  });
  win.webContents.on("render-process-gone", () => {
    pageWantsPreview = false;
    updatePreview();
  });
  win.on("show", updatePreview);
  win.on("hide", updatePreview);
  win.on("minimize", updatePreview);
  win.on("restore", updatePreview);
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(import.meta.dirname, "../renderer/index.html"));
  return win;
}

function trayHintShown(): boolean {
  try {
    return Boolean(JSON.parse(readFileSync(UI_FILE, "utf8")).trayHintShown);
  } catch {
    return false;
  }
}

function saveUi(patch: Record<string, unknown>): void {
  let ui: Record<string, unknown> = {};
  try {
    ui = JSON.parse(readFileSync(UI_FILE, "utf8"));
  } catch {
    // new file
  }
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(UI_FILE, `${JSON.stringify({ ...ui, ...patch }, null, 2)}\n`);
}

function showTrayHint(): void {
  saveUi({ trayHintShown: true });
  if (Notification.isSupported()) {
    new Notification({
      title: t.appName,
      body: t.trayHint,
      icon: join(RESOURCES, "icon.png"),
    }).show();
  }
}

// ---------------------------------------------------------------- tray

let tray: Tray | null = null;

function updateTray(): void {
  if (!tray) return;
  const on = engine.config?.enabled ?? false;
  // the panel follows the desktop scheme, not our theme override
  const panelDark = appearance.dark ?? gtkDark;
  const icon = `tray-${on ? "on" : "off"}${panelDark ? "" : "-light"}.png`;
  tray.setImage(nativeImage.createFromPath(join(RESOURCES, icon)));
  tray.setToolTip(on ? t.trayTooltipOn : t.trayTooltipOff);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: t.trayOpen, click: () => showWindow() },
      {
        label: t.trayCamera,
        type: "checkbox",
        checked: on,
        click: (item) => engine.setEnabled(item.checked),
      },
      { type: "separator" },
      { label: t.trayQuit, click: () => void quit() },
    ]),
  );
}

// ---------------------------------------------------------------- autostart

function autostartEnabled(): boolean {
  return existsSync(AUTOSTART);
}

function setAutostart(enabled: boolean): boolean {
  if (enabled) {
    mkdirSync(dirname(AUTOSTART), { recursive: true });
    writeFileSync(
      AUTOSTART,
      [
        "[Desktop Entry]",
        "Type=Application",
        `Name=${t.appName}`,
        `Comment=${t.tagline}`,
        `Exec=${LAUNCHER} --background`,
        `Icon=${join(RESOURCES, "icon.png")}`,
        "Terminal=false",
        "X-GNOME-Autostart-enabled=true",
        "",
      ].join("\n"),
    );
  } else {
    rmSync(AUTOSTART, { force: true });
  }
  return autostartEnabled();
}

// ---------------------------------------------------------------- lifecycle

async function quit(): Promise<void> {
  if (quitting) return;
  quitting = true;
  stopWatchingAppearance?.();
  stopWatchingMinimized?.();
  win?.destroy();
  tray?.destroy();
  await engine.stop();
  app.exit(0);
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/** Development aid: `--capture=<dir>` saves a screenshot of every settings tab. */
async function capture(dir: string): Promise<void> {
  const w = showWindow();
  await sleep(2500);
  mkdirSync(dir, { recursive: true });
  const count: number = await w.webContents.executeJavaScript(
    "document.querySelectorAll('[role=tab]').length",
  );
  const shoot = async (i: number): Promise<void> => {
    if (i >= count) return;
    await w.webContents.executeJavaScript(
      `document.querySelectorAll('[role=tab]')[${i}].dispatchEvent(new MouseEvent('mousedown', {bubbles: true, button: 0}))`,
    );
    await sleep(500);
    const image = await w.webContents.capturePage();
    writeFileSync(join(dir, `tab-${i}.png`), image.toPNG());
    await shoot(i + 1);
  };
  await shoot(0);
}

function run(command: Command): void {
  if (command === "show") showWindow();
  else if (command === "toggle") engine.setEnabled(!(engine.config?.enabled ?? false));
  else if (command === "on") engine.setEnabled(true);
  else if (command === "off") engine.setEnabled(false);
  else if (command === "quit") void quit();
  else if (command.startsWith("capture:")) void capture(command.slice("capture:".length));
}

app.on("second-instance", (_event, argv, _cwd, data) => {
  const sent = typeof data === "object" && data !== null && "command" in data ? data.command : null;
  run(isCommand(sent) ? sent : parseCommand(argv));
});

// keep running in the tray when the window closes
app.on("window-all-closed", () => {});
process.on("SIGTERM", () => void quit());
process.on("SIGINT", () => void quit());

ipcMain.on("boot", (event) => {
  event.returnValue = { language, look: currentLook() } satisfies Boot;
});
ipcMain.handle("snapshot", (): Snapshot => ({
  config: engine.config,
  info: engine.info,
  status: engine.status,
  engineAlive: engine.alive,
  autostart: autostartEnabled(),
}));
ipcMain.on("engine:send", (_event, command: EngineCommand) => {
  if (command.type === "set" && command.patch.enabled !== undefined) {
    engine.setEnabled(command.patch.enabled);
    const { enabled: _enabled, ...rest } = command.patch;
    if (Object.keys(rest).length > 0) engine.send({ type: "set", patch: rest });
    return;
  }
  engine.send(command);
});
ipcMain.handle("autostart:set", (_event, enabled: boolean) => {
  const now = setAutostart(enabled);
  broadcast({ type: "autostart", enabled: now });
  return now;
});
ipcMain.on("theme:set", (_event, theme: unknown) => {
  if (!isThemePref(theme)) return;
  themePref = theme;
  saveUi({ theme });
  applyLook();
});
ipcMain.on("preview:set", (_event, on: boolean) => {
  pageWantsPreview = on;
  updatePreview();
});
ipcMain.on("app:quit", () => void quit());

async function main(): Promise<void> {
  await app.whenReady();
  language = pickLanguage([
    ...app.getPreferredSystemLanguages(),
    app.getSystemLocale(),
    app.getLocale(),
  ]);
  t = strings(language);
  appearance = await readAppearance();
  nativeTheme.themeSource = currentLook().dark ? "dark" : "light";
  stopWatchingAppearance = watchAppearance((a) => {
    appearance = a;
    applyLook();
  });

  // the page needs no camera, microphone or any other permission
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);

  tray = new Tray(nativeImage.createFromPath(join(RESOURCES, "tray-off.png")));
  tray.on("click", () => {
    if (win?.isVisible() && !kwinMinimized) win.close();
    else showWindow();
  });
  updateTray();

  engine.start();
  run(firstCommand === "background" ? "background" : firstCommand);
}

void main();
