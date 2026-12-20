/** Username generation for NEW accounts only (existing ones are preserved). */
export function slugPart(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function renderPattern(pattern: string, first: string, last: string): string {
  const f = slugPart(first);
  const l = slugPart(last);
  return pattern
    .replaceAll("{first}", f)
    .replaceAll("{last}", l)
    .replaceAll("{f}", f.slice(0, 1))
    .replaceAll("{l}", l.slice(0, 1))
    .replace(/\.{2,}/g, ".")
    .replace(/^[.-]+|[.-]+$/g, "");
}

/**
 * Generate a unique address: pattern@domain, then pattern2@domain, ...
 * `taken` holds every username, primary address and alias already in use
 * (lower-case) across the tenant, plus anything planned in this run.
 */
export function generateUsername(pattern: string, domain: string, first: string, last: string, taken: Set<string>): string {
  const local = renderPattern(pattern, first, last) || "user";
  for (let n = 1; n < 1000; n++) {
    const candidate = `${n === 1 ? local : `${local}${n}`}@${domain.toLowerCase()}`;
    if (!taken.has(candidate)) {
      taken.add(candidate);
      return candidate;
    }
  }
  throw new Error(`Could not find a free username for ${local}@${domain}`);
}
