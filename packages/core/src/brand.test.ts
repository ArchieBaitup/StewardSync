import { describe, expect, it } from "vitest";
import { brandPalette, contrast, DARK_SURFACE, LIGHT_SURFACE, normaliseHex, sniffLogo } from "./brand";

describe("brand", () => {
  it("normalises colours and rejects anything else", () => {
    expect(normaliseHex("#ABC")).toBe("#aabbcc");
    expect(normaliseHex("0f5c4d")).toBe("#0f5c4d");
    expect(normaliseHex("red")).toBeNull();
    expect(normaliseHex("#12345g")).toBeNull();
    expect(normaliseHex("#123456;background:url(x)")).toBeNull();
  });

  it("keeps a colour that already passes, and fixes one that doesn't, in both themes", () => {
    const ok = brandPalette("#0f5c4d");
    expect(ok.light).toBe("#0f5c4d");
    for (const c of ["#ffd400", "#7fdbff", "#111111", "#ff4136", "#0f5c4d"]) {
      const p = brandPalette(c);
      expect(contrast(p.light, LIGHT_SURFACE)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.dark, DARK_SURFACE)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.lightInk, p.light)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.darkInk, p.dark)).toBeGreaterThanOrEqual(4.5);
    }
    expect(brandPalette("#ffd400").adjusted).toBe(true);
  });

  it("recognises logos by their bytes only", () => {
    expect(sniffLogo(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("image/png");
    expect(sniffLogo(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffLogo(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffLogo(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
  });
});
