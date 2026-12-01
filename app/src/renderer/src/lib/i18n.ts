import { fmt, type Language, strings } from "../../../shared/i18n";

export const language: Language = window.smartCamera.boot.language;
export const t = strings(language);
export { fmt };

const LOCALES: Record<Language, string> = {
  en: "en-US",
  pt: "pt-BR",
  es: "es-ES",
  fr: "fr-FR",
  de: "de-DE",
  it: "it-IT",
};

/** Formats a number with the user's decimal separator. */
export function num(value: number, digits = 0): string {
  return new Intl.NumberFormat(LOCALES[language], {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

/** Formats a fraction (0.34) as a percentage in the user's style ("34%", "34 %"). */
export function percent(fraction: number): string {
  return new Intl.NumberFormat(LOCALES[language], { style: "percent" }).format(fraction);
}
