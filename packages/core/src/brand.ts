/**
 * Organisation branding helpers, shared by the API (validation) and the
 * portal (theme). An organisation picks one accent colour; we derive a light-
 * and a dark-theme version that always meet WCAG AA (4.5:1) for text and for
 * the text on buttons, so a customer can't make the portal unreadable.
 */

export const LIGHT_SURFACE = "#ffffff";
export const LIGHT_BG = "#f6f5f1";
export const DARK_SURFACE = "#131b19";
export const DARK_BG = "#0c1211";
const DARK_INK = "#062019";
const LIGHT_INK = "#ffffff";

export function normaliseHex(input: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(input.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join("") : m[1]!;
  return `#${h.toLowerCase()}`;
}

function rgb(hex: string): [number, number, number] {
  const h = hex.slice(1);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}
function toHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;
}
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function mix(hex: string, toward: string, t: number): string {
  const a = rgb(hex);
  const b = rgb(toward);
  return toHex([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
}
/** Moves the colour toward `toward` in small steps until `ok` holds. */
function adjust(hex: string, toward: string, ok: (c: string) => boolean): string {
  for (let t = 0; t <= 1.0001; t += 0.04) {
    const c = mix(hex, toward, Math.min(1, t));
    if (ok(c)) return c;
  }
  return toward;
}

export interface BrandPalette {
  /** Accent for the light theme: ≥4.5:1 on the light surface and background. */
  light: string;
  lightInk: string;
  /** Accent for the dark theme: ≥4.5:1 on the dark surface and background. */
  dark: string;
  darkInk: string;
  /** True when the chosen colour had to be adjusted for a theme. */
  adjusted: boolean;
}

export function brandPalette(input: string): BrandPalette {
  const hex = normaliseHex(input);
  if (!hex) throw new Error("not a colour");
  const light = adjust(hex, "#000000", (c) => contrast(c, LIGHT_SURFACE) >= 4.5 && contrast(c, LIGHT_BG) >= 4.5);
  const dark = adjust(hex, "#ffffff", (c) => contrast(c, DARK_SURFACE) >= 4.5 && contrast(c, DARK_BG) >= 4.5);
  return {
    light,
    lightInk: contrast(LIGHT_INK, light) >= 4.5 ? LIGHT_INK : DARK_INK,
    dark,
    darkInk: contrast(DARK_INK, dark) >= 4.5 ? DARK_INK : LIGHT_INK,
    adjusted: light !== hex || dark !== hex,
  };
}

export const LOGO_MAX_BYTES = 256 * 1024;
export type LogoMime = "image/png" | "image/jpeg" | "image/webp";

/** Identifies a logo by its bytes, never by the name or type the browser sent. */
export function sniffLogo(bytes: Uint8Array): LogoMime | null {
  const at = (i: number, ...v: number[]) => v.every((x, j) => bytes[i + j] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}
