import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { KeyRing, parseMasterKey } from "./crypto";

describe("envelope encryption", () => {
  const ring = new KeyRing(randomBytes(32));
  const org = "11111111-1111-1111-1111-111111111111";

  it("round-trips a secret", () => {
    const dk = ring.newDataKey(org);
    const ct = ring.encrypt(org, dk, "cs_oauth2_secret");
    expect(ct.startsWith("v1.")).toBe(true);
    expect(ct).not.toContain("cs_oauth2_secret");
    expect(ring.decrypt(org, dk, ct)).toBe("cs_oauth2_secret");
  });

  it("refuses ciphertext moved to another organisation", () => {
    const other = "22222222-2222-2222-2222-222222222222";
    const dk = ring.newDataKey(org);
    const ct = ring.encrypt(org, dk, "x");
    expect(() => ring.decrypt(other, dk, ct)).toThrow();
  });

  it("refuses a different master key", () => {
    const dk = ring.newDataKey(org);
    const ct = ring.encrypt(org, dk, "x");
    expect(() => new KeyRing(randomBytes(32)).decrypt(org, dk, ct)).toThrow();
  });

  it("validates the master key", () => {
    expect(() => parseMasterKey(undefined)).toThrow();
    expect(() => parseMasterKey(Buffer.alloc(16).toString("base64"))).toThrow();
    expect(parseMasterKey(randomBytes(32).toString("base64")).length).toBe(32);
  });
});
