import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Envelope encryption for provider secrets and private URLs.
 *
 *   master key (env / file / KMS)  --encrypts-->  per-organisation data key
 *   data key                       --encrypts-->  secrets in that organisation
 *
 * Format: "v1." + base64url(iv[12] | tag[16] | ciphertext). AES-256-GCM with
 * the organisation id as associated data, so a ciphertext copied into another
 * organisation fails to decrypt.
 */
const VERSION = "v1.";

function seal(key: Buffer, plaintext: Buffer, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad, "utf8"));
  const body = Buffer.concat([c.update(plaintext), c.final()]);
  return VERSION + Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}

function open(key: Buffer, sealed: string, aad: string): Buffer {
  if (!sealed.startsWith(VERSION)) throw new Error("Unsupported ciphertext version");
  const raw = Buffer.from(sealed.slice(VERSION.length), "base64url");
  const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  d.setAAD(Buffer.from(aad, "utf8"));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
}

export function parseMasterKey(value: string | undefined): Buffer {
  if (!value) throw new Error("MASTER_KEY is not set (32 bytes, base64)");
  const key = Buffer.from(value, "base64");
  if (key.length !== 32) throw new Error("MASTER_KEY must decode to exactly 32 bytes");
  return key;
}

export class KeyRing {
  constructor(private readonly masterKey: Buffer) {}

  /** Create a new data key for an organisation, returned encrypted. */
  newDataKey(organisationId: string): string {
    return seal(this.masterKey, randomBytes(32), `datakey:${organisationId}`);
  }

  private dataKey(organisationId: string, dataKeyEnc: string): Buffer {
    return open(this.masterKey, dataKeyEnc, `datakey:${organisationId}`);
  }

  encrypt(organisationId: string, dataKeyEnc: string, plaintext: string): string {
    return seal(this.dataKey(organisationId, dataKeyEnc), Buffer.from(plaintext, "utf8"), `secret:${organisationId}`);
  }

  decrypt(organisationId: string, dataKeyEnc: string, sealed: string): string {
    return open(this.dataKey(organisationId, dataKeyEnc), sealed, `secret:${organisationId}`).toString("utf8");
  }
}
