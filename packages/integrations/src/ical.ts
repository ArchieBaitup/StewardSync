/**
 * Minimal RFC 5545 reader for personal rota/calendar feeds: VEVENTs with
 * UID, RECURRENCE-ID, SUMMARY, DESCRIPTION, LOCATION, DTSTART, DTEND and
 * STATUS. Recurring masters (RRULE) are expanded by the feed producer in
 * practice; we import each instance by UID + RECURRENCE-ID and skip RRULE
 * masters rather than guess at expansion.
 */
export interface IcalEvent {
  key: string;
  uid: string;
  summary: string;
  description: string;
  location: string;
  start: string;
  end: string;
  allDay: boolean;
  cancelled: boolean;
  hasRrule: boolean;
}

function unfold(text: string): string[] {
  return text.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "").split(/\r?\n/);
}

function unescape(v: string): string {
  return v.replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\");
}

/** Convert an iCal date/date-time to ISO (UTC when Z or no TZID given). */
export function icalDateToIso(value: string, params: Record<string, string>): { iso: string; allDay: boolean } {
  if (params.VALUE === "DATE" || /^\d{8}$/.test(value)) {
    return { iso: `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T00:00:00Z`, allDay: true };
  }
  const m = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) throw new Error(`Unrecognised date ${value}`);
  const [, y, mo, d, h, mi, s, z] = m;
  const naive = `${y}-${mo}-${d}T${h}:${mi}:${s}`;
  if (z === "Z") return { iso: `${naive}Z`, allDay: false };
  const tz = params.TZID ?? "Europe/London";
  return { iso: zonedToUtc(naive, tz), allDay: false };
}

/** Wall-clock time in an IANA zone to UTC ISO, using Intl (handles BST). */
export function zonedToUtc(naive: string, timeZone: string): string {
  const guess = new Date(`${naive}Z`);
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = Object.fromEntries(fmt.formatToParts(guess).map((p) => [p.type, p.value]));
  const asZone = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!);
  const offset = asZone - guess.getTime();
  return new Date(guess.getTime() - offset).toISOString().replace(".000Z", "Z");
}

export function parseIcal(text: string): IcalEvent[] {
  const out: IcalEvent[] = [];
  let cur: Record<string, { value: string; params: Record<string, string> }> | null = null;
  for (const line of unfold(text)) {
    if (line === "BEGIN:VEVENT") {
      cur = {};
      continue;
    }
    if (line === "END:VEVENT" && cur) {
      const uid = cur.UID?.value;
      const ds = cur.DTSTART;
      if (uid && ds) {
        const start = icalDateToIso(ds.value, ds.params);
        const end = cur.DTEND ? icalDateToIso(cur.DTEND.value, cur.DTEND.params) : start;
        const rid = cur["RECURRENCE-ID"]?.value;
        out.push({
          key: rid ? `${uid}#${rid}` : uid,
          uid,
          summary: unescape(cur.SUMMARY?.value ?? "(no title)"),
          description: unescape(cur.DESCRIPTION?.value ?? ""),
          location: unescape(cur.LOCATION?.value ?? ""),
          start: start.iso,
          end: end.iso,
          allDay: start.allDay,
          cancelled: (cur.STATUS?.value ?? "").toUpperCase() === "CANCELLED",
          hasRrule: Boolean(cur.RRULE),
        });
      }
      cur = null;
      continue;
    }
    if (!cur) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const [name, ...paramParts] = line.slice(0, idx).split(";");
    const params: Record<string, string> = {};
    for (const p of paramParts) {
      const [k, v] = p.split("=");
      if (k && v) params[k.toUpperCase()] = v.replace(/^"|"$/g, "");
    }
    cur[name!.toUpperCase()] = { value: line.slice(idx + 1), params };
  }
  return out;
}
