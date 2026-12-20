import { createHash } from "node:crypto";
import { fetchIcalFeed, parseIcal, type FetchLike, type GoogleClient, type M365Client } from "@stewardsync/integrations";

export type EventMap = Record<string, { id: string; hash: string }>;

const CALENDAR_NAME = "Rota and events (StewardSync)";

/**
 * Import a personal iCal feed into a dedicated calendar, idempotently:
 * create/update changed events, delete events that left the feed or were
 * cancelled. Only events in the dedicated calendar are ever touched.
 */
export async function syncCalendar(opts: {
  feedUrl: string;
  provider: "m365" | "google";
  m365?: M365Client | null;
  google?: GoogleClient | null;
  /** Entra object id, or Google primary email */
  userKey: string;
  calendarId: string | null;
  eventMap: EventMap;
  fetch?: FetchLike;
}): Promise<{ calendarId: string; eventMap: EventMap; created: number; updated: number; deleted: number }> {
  const text = await fetchIcalFeed(opts.feedUrl, opts.fetch);
  const events = parseIcal(text).filter((e) => !e.hasRrule || e.key.includes("#"));
  const client = opts.provider === "m365" ? opts.m365 : opts.google;
  if (!client) throw new Error("Calendar provider not connected");
  const calendarId = await client.ensureCalendar(opts.userKey, CALENDAR_NAME, opts.calendarId);
  const next: EventMap = {};
  let created = 0;
  let updated = 0;
  let deleted = 0;
  for (const e of events) {
    if (e.cancelled) continue;
    const hash = createHash("sha256").update(JSON.stringify([e.summary, e.description, e.location, e.start, e.end, e.allDay])).digest("hex").slice(0, 16);
    const prev = opts.eventMap[e.key];
    if (prev && prev.hash === hash) {
      next[e.key] = prev;
      continue;
    }
    const id = await client.upsertEvent(opts.userKey, calendarId, prev?.id ?? null, { uid: e.key, summary: e.summary, description: e.description, location: e.location, start: e.start, end: e.end, allDay: e.allDay });
    next[e.key] = { id, hash };
    if (prev) updated++;
    else created++;
  }
  for (const [k, v] of Object.entries(opts.eventMap)) {
    if (!next[k]) {
      await client.deleteEvent(opts.userKey, calendarId, v.id);
      deleted++;
    }
  }
  return { calendarId, eventMap: next, created, updated, deleted };
}
