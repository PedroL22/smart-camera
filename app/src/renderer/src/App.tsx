import { Camera, ScanFace, Video } from "lucide-react";
import { useState } from "react";
import type { ResetSection, ThemePref } from "../../shared/types";
import { Preview } from "@/components/preview";
import { BlurTab, FramingTab, GeneralTab, ImageTab } from "@/components/tabs";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEngine } from "@/hooks/use-engine";
import { fmt, num, t } from "@/lib/i18n";
import { statusText } from "@/lib/status";
import { cn } from "@/lib/utils";

const api = window.smartCamera;

export function App() {
  const engine = useEngine();
  const { config, info, status, engineAlive, look } = engine;
  const [theme, setThemeState] = useState<ThemePref>(look.theme);
  const enabled = config?.enabled ?? false;
  const deviceName = info?.outputName ?? null;
  const live = enabled && engineAlive && status?.state === "on";

  const setTheme = (next: ThemePref) => {
    setThemeState(next);
    api.setTheme(next);
  };

  const rec = info?.recommended ?? null;
  const reset = (section: ResetSection) => {
    api.send({ type: "reset", section });
    if (section === "all") setTheme("system");
  };

  const subtitle = !engineAlive
    ? t.engineDown
    : enabled
      ? statusText(status, deviceName)
      : t.stateOff;

  return (
    <div className="flex h-full">
      <main className="flex min-w-0 flex-1 flex-col gap-5 p-6">
        <header className="flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-primary/15 text-primary">
            <Camera className="size-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg leading-tight font-semibold">{t.appName}</h1>
            <p className="truncate text-sm text-muted-foreground">{t.tagline}</p>
          </div>
        </header>

        <Preview
          status={status}
          enabled={enabled}
          engineAlive={engineAlive}
          deviceName={deviceName}
        />

        <footer className="flex flex-col gap-3">
          <div className={cn("flex min-h-6 flex-wrap items-center gap-2", !live && "invisible")}>
            <Badge variant="secondary" className="tabular-nums">
              <Video />
              {fmt(t.fps, { fps: num(status?.fps ?? 0) })}
            </Badge>
            {config?.framing && (
              <>
                <Badge variant={status?.face ? "default" : "secondary"}>
                  <ScanFace />
                  {status?.face ? t.faceFound : t.faceSearching}
                </Badge>
                <Badge variant="secondary" className="tabular-nums">
                  {fmt(t.zoom, { zoom: num(status?.zoom ?? 1, 1) })}
                </Badge>
              </>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {fmt(t.callHint, { name: deviceName ?? t.appName })}
          </p>
        </footer>
      </main>

      <aside className="flex w-[420px] shrink-0 flex-col border-l bg-card">
        <label
          htmlFor="power"
          className="flex cursor-pointer items-center justify-between gap-4 border-b p-5"
        >
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-base font-semibold">{enabled ? t.cameraOn : t.cameraOff}</span>
            <span
              className={cn(
                "text-sm text-muted-foreground",
                status?.state === "error" && enabled && "text-destructive",
              )}
            >
              {subtitle}
            </span>
          </div>
          <Switch
            id="power"
            checked={enabled}
            disabled={!config}
            onCheckedChange={(on) => engine.set({ enabled: on })}
            className="scale-125"
          />
        </label>

        {config && (
          <Tabs defaultValue="blur" className="flex min-h-0 flex-1 flex-col gap-0">
            <TabsList className="mx-5 mt-4 flex h-auto w-auto">
              <TabsTrigger value="blur" className="flex-auto px-2.5 py-1.5">
                {t.tabBlur}
              </TabsTrigger>
              <TabsTrigger value="framing" className="flex-auto px-2.5 py-1.5">
                {t.tabFraming}
              </TabsTrigger>
              <TabsTrigger value="image" className="flex-auto px-2.5 py-1.5">
                {t.tabImage}
              </TabsTrigger>
              <TabsTrigger value="general" className="flex-auto px-2.5 py-1.5">
                {t.tabGeneral}
              </TabsTrigger>
            </TabsList>
            {(
              [
                [
                  "blur",
                  <BlurTab
                    key="blur"
                    config={config}
                    set={engine.set}
                    rec={rec}
                    reset={() => reset("blur")}
                  />,
                ],
                [
                  "framing",
                  <FramingTab
                    key="framing"
                    config={config}
                    set={engine.set}
                    rec={rec}
                    reset={() => reset("framing")}
                  />,
                ],
                [
                  "image",
                  <ImageTab
                    key="image"
                    config={config}
                    set={engine.set}
                    rec={rec}
                    reset={() => reset("image")}
                    info={info}
                  />,
                ],
                [
                  "general",
                  <GeneralTab
                    key="general"
                    config={config}
                    set={engine.set}
                    rec={rec}
                    reset={() => reset("all")}
                    info={info}
                    autostart={engine.autostart}
                    setAutostart={(on) => void engine.setAutostart(on)}
                    theme={theme}
                    setTheme={setTheme}
                    quit={() => api.quit()}
                  />,
                ],
              ] as const
            ).map(([value, content]) => (
              <TabsContent key={value} value={value} className="min-h-0 flex-1">
                <ScrollArea className="h-full">
                  <div className="p-5 pb-8">{content}</div>
                </ScrollArea>
              </TabsContent>
            ))}
          </Tabs>
        )}
      </aside>
    </div>
  );
}
