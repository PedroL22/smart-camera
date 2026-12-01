import type { Look } from "../../../shared/types";

/** sRGB channel (0–255) to linear light. */
function linear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Applies light/dark and the desktop accent color to the page. */
export function applyLook(look: Look): void {
  const root = document.documentElement;
  root.classList.toggle("dark", look.dark);
  root.style.colorScheme = look.dark ? "dark" : "light";
  if (!look.accent) {
    root.style.removeProperty("--primary");
    root.style.removeProperty("--ring");
    root.style.removeProperty("--primary-foreground");
    return;
  }
  const [r = 0, g = 0, b = 0] = look.accent.split(" ").map(Number);
  // relative luminance decides black or white text on the accent
  const luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  root.style.setProperty("--primary", `rgb(${r} ${g} ${b})`);
  root.style.setProperty("--ring", `rgb(${r} ${g} ${b})`);
  root.style.setProperty(
    "--primary-foreground",
    luminance > 0.3 ? "oklch(0.18 0 0)" : "oklch(0.985 0 0)",
  );
}
