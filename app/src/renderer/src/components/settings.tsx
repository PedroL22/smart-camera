import { type ReactNode, useId, useState } from "react";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

export function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-5">
      {title && (
        <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {title}
        </h3>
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
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}

export function SwitchRow({ label, hint, checked, disabled, onCheckedChange }: SwitchRowProps) {
  const id = useId();
  return (
    <div className={cn("flex items-start justify-between gap-4", disabled && "opacity-50")}>
      <div className="flex flex-col gap-1">
        <Label htmlFor={id} className="text-sm leading-snug">
          {label}
        </Label>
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
  disabled?: boolean;
  onChange: (value: number) => void;
}

export function SliderRow(props: SliderRowProps) {
  const { label, hint, value, min, max, step, format, invert, disabled, onChange } = props;
  const id = useId();
  // while dragging, show the local value so echoes from the engine can't make the thumb jump
  const [dragging, setDragging] = useState<number | null>(null);
  const shown = dragging ?? value;
  const toSlider = (v: number) => (invert ? min + max - v : v);
  const round = (v: number) => Math.round(v / step) * step;

  return (
    <div className={cn("flex flex-col gap-2.5", disabled && "opacity-50")}>
      <div className="flex items-baseline justify-between gap-4">
        <Label htmlFor={id} className="text-sm">
          {label}
        </Label>
        <span className="text-sm text-muted-foreground tabular-nums">{format(shown)}</span>
      </div>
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
      {hint && <Hint>{hint}</Hint>}
    </div>
  );
}
