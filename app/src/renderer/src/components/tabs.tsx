import { Monitor, Moon, Power, RotateCcw, Sun } from "lucide-react";
import {
  type CameraControl,
  type Config,
  type ConfigPatch,
  type Info,
  isThemePref,
  type ThemePref,
} from "../../../shared/types";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { fmt, num, percent, t } from "@/lib/i18n";
import {
  ConfirmButton,
  Hint,
  RecommendedButton,
  ResetArrow,
  Section,
  SliderRow,
  SwitchRow,
} from "./settings";

interface TabProps {
  config: Config;
  set: (patch: ConfigPatch) => void;
  /** recommended values (null until the engine reports them) */
  rec: Config | null;
  /** puts this tab's settings back to the recommended values */
  reset: () => void;
}

const secs = (v: number) => fmt(t.seconds, { v: num(v, 2) });
const times = (digits: number) => (v: number) => `${num(v, digits)}x`;

export function BlurTab({ config, set, rec, reset }: TabProps) {
  return (
    <div className="flex flex-col gap-8">
      <Section>
        <SwitchRow
          label={t.blurEnable}
          checked={config.blur}
          recommended={rec?.blur}
          onCheckedChange={(blur) => set({ blur })}
        />
        <SliderRow
          label={t.blurStrength}
          hint={t.blurStrengthHint}
          value={config.blur_strength}
          recommended={rec?.blur_strength}
          min={1}
          max={20}
          step={1}
          format={(v) => num(v)}
          disabled={!config.blur}
          onChange={(blur_strength) => set({ blur_strength })}
        />
      </Section>
      <Section title={t.sectionWhoSharp}>
        <SwitchRow
          label={t.onlyMain}
          hint={t.onlyMainHint}
          checked={config.only_main_person}
          recommended={rec?.only_main_person}
          disabled={!config.blur}
          onCheckedChange={(only_main_person) => set({ only_main_person })}
        />
        <SliderRow
          label={t.minFace}
          hint={t.minFaceHint}
          value={config.min_face_height}
          recommended={rec?.min_face_height}
          min={0.05}
          max={0.3}
          step={0.01}
          format={(v) => fmt(t.minFaceValue, { pct: percent(v) })}
          onChange={(min_face_height) => set({ min_face_height })}
        />
      </Section>
      <RecommendedButton onConfirm={reset} />
    </div>
  );
}

export function FramingTab({ config, set, rec, reset }: TabProps) {
  const off = !config.framing;
  return (
    <div className="flex flex-col gap-8">
      <Section>
        <SwitchRow
          label={t.framingEnable}
          checked={config.framing}
          recommended={rec?.framing}
          onCheckedChange={(framing) => set({ framing })}
        />
        <SliderRow
          label={t.faceSize}
          hint={t.faceSizeHint}
          value={config.face_size}
          recommended={rec?.face_size}
          min={0.15}
          max={0.55}
          step={0.01}
          format={percent}
          disabled={off}
          onChange={(face_size) => set({ face_size })}
        />
        <SliderRow
          label={t.facePosition}
          hint={t.facePositionHint}
          value={config.face_position}
          recommended={rec?.face_position}
          min={0.25}
          max={0.6}
          step={0.01}
          format={(v) => fmt(t.facePositionValue, { pct: percent(v) })}
          disabled={off}
          onChange={(face_position) => set({ face_position })}
        />
      </Section>
      <Section title={t.sectionSpeed}>
        <SliderRow
          label={t.followTime}
          hint={t.followTimeHint}
          value={config.follow_time}
          recommended={rec?.follow_time}
          min={0.06}
          max={1}
          step={0.02}
          invert
          format={secs}
          disabled={off}
          onChange={(follow_time) => set({ follow_time })}
        />
        <SliderRow
          label={t.zoomTime}
          value={config.zoom_time}
          recommended={rec?.zoom_time}
          min={0.1}
          max={1.5}
          step={0.05}
          invert
          format={secs}
          disabled={off}
          onChange={(zoom_time) => set({ zoom_time })}
        />
        <SliderRow
          label={t.lostHold}
          hint={t.lostHoldHint}
          value={config.lost_face_hold}
          recommended={rec?.lost_face_hold}
          min={0}
          max={5}
          step={0.25}
          format={secs}
          disabled={off}
          onChange={(lost_face_hold) => set({ lost_face_hold })}
        />
      </Section>
      <Section title={t.sectionStability}>
        <SliderRow
          label={t.deadzone}
          hint={t.deadzoneHint}
          value={config.deadzone}
          recommended={rec?.deadzone}
          min={0}
          max={0.15}
          step={0.01}
          format={percent}
          disabled={off}
          onChange={(deadzone) => set({ deadzone })}
        />
        <SliderRow
          label={t.zoomDeadzone}
          value={config.zoom_deadzone}
          recommended={rec?.zoom_deadzone}
          min={0}
          max={0.3}
          step={0.01}
          format={percent}
          disabled={off}
          onChange={(zoom_deadzone) => set({ zoom_deadzone })}
        />
      </Section>
      <Section title={t.sectionLimits}>
        <SliderRow
          label={t.minZoom}
          hint={t.minZoomHint}
          value={config.min_zoom}
          recommended={rec?.min_zoom}
          min={1}
          max={2}
          step={0.05}
          format={times(2)}
          disabled={off}
          onChange={(min_zoom) =>
            set(min_zoom > config.max_zoom ? { min_zoom, max_zoom: min_zoom } : { min_zoom })
          }
        />
        <SliderRow
          label={t.maxZoom}
          value={config.max_zoom}
          recommended={rec?.max_zoom}
          min={1.2}
          max={4}
          step={0.1}
          format={times(1)}
          disabled={off}
          onChange={(max_zoom) =>
            set(max_zoom < config.min_zoom ? { max_zoom, min_zoom: max_zoom } : { max_zoom })
          }
        />
      </Section>
      <RecommendedButton onConfirm={reset} />
    </div>
  );
}

const IMAGE_CONTROLS: { name: string; label: () => string; hint?: () => string }[] = [
  { name: "white_balance_temperature", label: () => t.wbTemp, hint: () => t.wbTempHint },
  { name: "brightness", label: () => t.brightness },
  { name: "contrast", label: () => t.contrast },
  { name: "saturation", label: () => t.saturation, hint: () => t.saturationHint },
  { name: "gain", label: () => t.gain, hint: () => t.gainHint },
  { name: "sharpness", label: () => t.sharpness },
];

export function ImageTab({ config, set, rec, reset, info }: TabProps & { info: Info | null }) {
  const controls = info?.controls ?? {};
  const values = config.camera_controls;
  const wb = controls.white_balance_automatic;
  const wbAuto = (values.white_balance_automatic ?? wb?.value ?? 1) === 1;
  const sliders = IMAGE_CONTROLS.filter((c) => controls[c.name]?.type === "int");

  const valueOf = (name: string, control: CameraControl) =>
    values[name] ?? control.value ?? control.default ?? control.min ?? 0;

  const toDefaults = () => {
    const patch: Record<string, number | null> = { white_balance_temperature: null };
    for (const [name, control] of Object.entries(controls)) {
      if (name !== "white_balance_temperature" && control.default !== undefined && name in values) {
        patch[name] = control.default;
      }
    }
    if (wb) patch.white_balance_automatic = 1;
    set({ camera_controls: patch });
  };

  const mirror = (
    <SwitchRow
      label={t.mirror}
      hint={t.mirrorHint}
      checked={config.mirror}
      recommended={rec?.mirror}
      onCheckedChange={(on) => set({ mirror: on })}
    />
  );

  if (!wb && sliders.length === 0) {
    return (
      <div className="flex flex-col gap-8">
        <Section>{mirror}</Section>
        <Hint>{t.noControls}</Hint>
        <RecommendedButton onConfirm={reset} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <Section>{mirror}</Section>
      <Section>
        <Hint>{t.imageHint}</Hint>
        {wb && (
          <SwitchRow
            label={t.wbAuto}
            checked={wbAuto}
            recommended={
              rec?.camera_controls.white_balance_automatic === undefined
                ? undefined
                : rec.camera_controls.white_balance_automatic === 1
            }
            onCheckedChange={(on) => {
              const temp = controls.white_balance_temperature;
              set({
                camera_controls: {
                  white_balance_automatic: on ? 1 : 0,
                  white_balance_temperature:
                    on || !temp ? null : valueOf("white_balance_temperature", temp),
                },
              });
            }}
          />
        )}
        {sliders.map(({ name, label, hint }) => {
          const control = controls[name];
          if (!control) return null;
          const isTemp = name === "white_balance_temperature";
          return (
            <SliderRow
              key={name}
              label={label()}
              hint={hint?.()}
              value={valueOf(name, control)}
              recommended={rec?.camera_controls[name]}
              min={control.min ?? 0}
              max={control.max ?? 255}
              step={Math.max(1, control.step ?? 1)}
              format={(v) => num(v)}
              disabled={isTemp && wbAuto}
              onChange={(v) => set({ camera_controls: { [name]: v } })}
            />
          );
        })}
      </Section>
      <Button variant="outline" className="self-start" onClick={toDefaults}>
        <RotateCcw />
        {t.cameraDefaults}
      </Button>
      <RecommendedButton onConfirm={reset} />
    </div>
  );
}

interface GeneralTabProps extends TabProps {
  info: Info | null;
  autostart: boolean;
  setAutostart: (enabled: boolean) => void;
  theme: ThemePref;
  setTheme: (theme: ThemePref) => void;
  quit: () => void;
}

export function GeneralTab(props: GeneralTabProps) {
  const { config, set, rec, reset, info, autostart, setAutostart, theme, setTheme, quit } = props;
  const quality = config.output_height >= 1080 ? "1080" : "720";

  return (
    <div className="flex flex-col gap-8">
      <Section>
        <SwitchRow
          label={t.autostart}
          hint={t.autostartHint}
          checked={autostart}
          onCheckedChange={setAutostart}
        />
      </Section>

      <Section title={t.sectionAppearance}>
        <div className="flex flex-col gap-2.5">
          <div className="flex min-h-5 items-center gap-1.5">
            <Label className="text-sm">{t.theme}</Label>
            {theme !== "system" && <ResetArrow onReset={() => setTheme("system")} />}
          </div>
          <ToggleGroup
            type="single"
            variant="outline"
            value={theme}
            onValueChange={(v) => isThemePref(v) && setTheme(v)}
            className="w-full"
          >
            <ToggleGroupItem value="system" className="flex-1">
              <Monitor />
              {t.themeSystem}
            </ToggleGroupItem>
            <ToggleGroupItem value="light" className="flex-1">
              <Sun />
              {t.themeLight}
            </ToggleGroupItem>
            <ToggleGroupItem value="dark" className="flex-1">
              <Moon />
              {t.themeDark}
            </ToggleGroupItem>
          </ToggleGroup>
          <Hint>{t.themeHint}</Hint>
        </div>
      </Section>

      <Section
        title={t.sectionWebcam}
        onReset={
          rec && config.camera !== rec.camera ? () => set({ camera: rec.camera }) : undefined
        }
      >
        <Select value={config.camera} onValueChange={(camera) => set({ camera })}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t.webcamAuto}</SelectItem>
            {info?.cameras.map((c) => (
              <SelectItem key={c.path} value={c.path}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Section>

      <Section
        title={t.sectionQuality}
        onReset={
          rec && config.output_height !== rec.output_height
            ? () => set({ output_width: rec.output_width, output_height: rec.output_height })
            : undefined
        }
      >
        <div className="flex flex-col gap-2.5">
          <Select
            value={quality}
            onValueChange={(v) =>
              set(
                v === "1080"
                  ? { output_width: 1920, output_height: 1080 }
                  : { output_width: 1280, output_height: 720 },
              )
            }
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="720">{t.quality720}</SelectItem>
              <SelectItem value="1080">{t.quality1080}</SelectItem>
            </SelectContent>
          </Select>
          <Hint>{t.qualityHint}</Hint>
        </div>
      </Section>

      <Section title={t.sectionApp}>
        <Hint>{t.closeHint}</Hint>
        <Button variant="outline" className="self-start" onClick={quit}>
          <Power />
          {t.quit}
        </Button>
      </Section>
      <div className="border-t pt-6">
        <ConfirmButton
          label={t.resetAll}
          title={t.resetTitle}
          body={t.resetBody}
          action={t.reset}
          onConfirm={reset}
        />
      </div>
    </div>
  );
}
