import { RotateCcw, Undo2 } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * The small arrow shown next to a setting that differs from its recommended value.
 * Clicking it puts just that setting back.
 */
export function ResetArrow({ hint, onReset }: { hint?: string; onReset: () => void }) {
  const label = hint ? `${t.resetToRecommended} (${hint})` : t.resetToRecommended;
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onReset}
      className="inline-grid size-5 shrink-0 cursor-pointer place-items-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Undo2 className="size-3.5" />
    </button>
  );
}

interface SectionProps {
  title?: string;
  /** shows the reset arrow next to the title */
  onReset?: () => void;
  children: ReactNode;
}

export function Section({ title, onReset, children }: SectionProps) {
  return (
    <section className="flex flex-col gap-5">
      {title && (
        <div className="flex h-5 items-center gap-1.5">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {title}
          </h3>
          {onReset && <ResetArrow onReset={onReset} />}
        </div>
      )}
      {children}
    </section>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className="text-xs leading-relaxed text-muted-foreground">{children}</p>;
}

interface SwitchRowProps {
  label: string;
  hint?: string;
  checked: boolean;
  /** shows the reset arrow while the switch differs from this */
  recommended?: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}

export function SwitchRow(props: SwitchRowProps) {
  const { label, hint, checked, recommended, disabled, onCheckedChange } = props;
  const id = useId();
  const changed = recommended !== undefined && checked !== recommended;
  return (
    <div className={cn("flex items-start justify-between gap-4", disabled && "opacity-50")}>
      <div className="flex flex-col gap-1">
        <div className="flex min-h-5 items-center gap-1.5">
          <Label htmlFor={id} className="text-sm leading-snug">
            {label}
          </Label>
          {changed && !disabled && <ResetArrow onReset={() => onCheckedChange(recommended)} />}
        </div>
        {hint && <Hint>{hint}</Hint>}
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        className="mt-0.5"
      />
    </div>
  );
}

interface SliderRowProps {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  /** the slider grows to the left (for "time" settings, where right = faster) */
  invert?: boolean;
  /** marks the recommended value on the track */
  recommended?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}

export function SliderRow(props: SliderRowProps) {
  const { label, hint, value, min, max, step, format, invert, disabled, recommended, onChange } =
    props;
  const id = useId();
  // while dragging, show the local value so echoes from the engine can't make the thumb jump
  const [dragging, setDragging] = useState<number | null>(null);
  const shown = dragging ?? value;
  const toSlider = (v: number) => (invert ? min + max - v : v);
  const round = (v: number) => Math.round(v / step) * step;
  const changed = recommended !== undefined && Math.abs(value - recommended) > step / 2;

  return (
    <div className={cn("flex flex-col gap-2.5", disabled && "opacity-50")}>
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-h-5 items-center gap-1.5">
          <Label htmlFor={id} className="text-sm">
            {label}
          </Label>
          {changed && !disabled && (
            <ResetArrow hint={format(recommended)} onReset={() => onChange(recommended)} />
          )}
        </div>
        <span className="text-sm text-muted-foreground tabular-nums">{format(shown)}</span>
      </div>
      <div className="relative">
        {recommended !== undefined && (
          <RecommendedMark
            fraction={(toSlider(recommended) - min) / (max - min)}
            label={`${t.recommended}: ${format(recommended)}`}
          />
        )}
        <Slider
          id={id}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          value={[toSlider(shown)]}
          onValueChange={([v]) => {
            if (v === undefined) return;
            const real = round(toSlider(v));
            setDragging(real);
            onChange(real);
          }}
          onValueCommit={() => setDragging(null)}
        />
      </div>
      {hint && <Hint>{hint}</Hint>}
    </div>
  );
}

/** A small tick above the track where the recommended value sits (the thumb is 16 px wide). */
function RecommendedMark({ fraction, label }: { fraction: number; label: string }) {
  const f = Math.min(1, Math.max(0, fraction));
  return (
    <span
      title={label}
      aria-hidden
      className="absolute -top-2 h-1.5 w-0.5 -translate-x-1/2 rounded-full bg-muted-foreground/60"
      style={{ left: `calc(8px + (100% - 16px) * ${f})` }}
    />
  );
}

interface ConfirmButtonProps {
  label: string;
  title: string;
  body: string;
  action: string;
  onConfirm: () => void;
}

/** A button that asks before applying. */
export function ConfirmButton({ label, title, body, action, onConfirm }: ConfirmButtonProps) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" className="self-start">
          <RotateCcw />
          {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The "use recommended settings" button at the bottom of a tab. */
export function RecommendedButton({ onConfirm }: { onConfirm: () => void }) {
  return (
    <div className="border-t pt-6">
      <ConfirmButton
        label={t.applyRecommended}
        title={t.applyRecommendedTitle}
        body={t.applyRecommendedBody}
        action={t.apply}
        onConfirm={onConfirm}
      />
    </div>
  );
}
