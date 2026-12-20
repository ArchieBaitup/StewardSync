/** Structured logs. Only ids and counts are logged, never personal data or secrets. */
export function log(level: "info" | "warn" | "error", msg: string, fields: Record<string, string | number | boolean | null | undefined> = {}) {
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields });
  if (level === "error") process.stderr.write(line + "\n");
  else process.stdout.write(line + "\n");
}
