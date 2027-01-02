/**
 * Post timestamps. ONE implementation, shared by the store and the renderer.
 *
 * A post used to store DATE ONLY - toISOString().slice(0,10) - so the clock was
 * discarded at WRITE time and no renderer could recover it. New posts store the
 * full instant; the label is formatted here.
 *
 * LEGACY VALUES HAVE NO TIME. Parsing "2026-12-23" as UTC midnight and converting
 * to Asia/Kolkata yields 05:30 - a fact nobody recorded. Date-only therefore stays
 * date-only, and its datetime attribute stays the date, which is valid HTML.
 * Two gates and the live data still carry date-only, so BOTH shapes are accepted.
 *
 * CALENDAR, NOT SHAPE. A regex plus Date.parse accepted 2027-02-31: the runtime
 * normalised it instead of refusing. The parsed value is therefore ROUND-TRIPPED
 * back to ISO and compared with the input - date part always, clock part for an
 * instant. A rolled-over value no longer matches, so it is refused.
 *
 * MAX_STAMP is the length of the longest legal shape, asserted as an invariant by
 * the gate. It is defence in depth, not the mechanism that refuses bad input; the
 * previous value of 32 was unreachable and a gate label claimed otherwise.
 *
 * The zone is the SITE's (availability.json), not the build machine's and not the
 * visitor's. An unknown zone falls back to UTC - Intl throws on a bad timeZone.
 * hourCycle is EXPLICIT: en-GB with hour12:false maps to h24 on some ICU builds,
 * which renders midnight as 24:00. h23 pins it to 00:00.
 *
 * Pure: no fs, no path, no store. The renderer does its own escaping.
 */
export const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
export const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
export const MAX_STAMP = 24;   // '2027-01-02T18:45:00.000Z'.length

/** The two accepted shapes, calendar-checked. Anything else is refused. */
export function isStamp(v) {
  const s = String(v == null ? '' : v);
  if (s === '') return true;
  if (s.length > MAX_STAMP) return false;
  const dateOnly = DATE_ONLY.test(s);
  if (!dateOnly && !INSTANT.test(s)) return false;
  const d = new Date(dateOnly ? s + 'T00:00:00Z' : s);
  if (Number.isNaN(d.getTime())) return false;
  // ROUND TRIP. Normalisation is not acceptance.
  const iso = d.toISOString();
  if (iso.slice(0, 10) !== s.slice(0, 10)) return false;
  if (!dateOnly && iso.slice(11, 19) !== s.slice(11, 19)) return false;
  return true;
}

/** Server-set creation time. Full instant, never truncated. */
export function stampNow() { return new Date().toISOString(); }

/** A zone Intl will accept, or UTC. Never throws. */
export function safeZone(tz) {
  const z = String(tz || 'UTC');
  try { new Intl.DateTimeFormat('en-GB', { timeZone: z }); return z; } catch { return 'UTC'; }
}

/**
 * { datetime, label, hasTime } or null for empty/invalid.
 * datetime is the machine value; label is what a person reads.
 */
export function stamp(v, tz) {
  const s = String(v == null ? '' : v);
  if (s === '' || !isStamp(s)) return null;
  if (DATE_ONLY.test(s)) {
    const label = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric'
    }).format(new Date(s + 'T00:00:00Z'));
    return { datetime: s, label, hasTime: false };
  }
  const zone = safeZone(tz);
  const label = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).format(new Date(s)) + ' · ' + zone;
  return { datetime: s, label, hasTime: true };
}
