/** Keys that must never be written to audit details. */
const SECRET_KEY = /pass(word)?|secret|token|authorization|cookie|api[_-]?key|private[_-]?key|ical_?url/i;

/**
 * Strip secret-looking keys from a detail object before it is audited.
 * Defence in depth: callers should not pass secrets at all.
 */
export function redactDetail(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[truncated]";
  if (Array.isArray(value)) return value.map((v) => redactDetail(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEY.test(k) ? "[redacted]" : redactDetail(v, depth + 1);
    }
    return out;
  }
  return value;
}
