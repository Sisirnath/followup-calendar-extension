// Pure scheduling logic (no Chrome APIs) so it can be unit-tested with Node.
// Tasks are only booked inside the user's "work windows" (Rules tab), e.g. Mon–Fri 06:00–07:15.

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const STEP = 15 * MIN; // slots snap to quarter hours when we have to move them
const HORIZON = 14 * DAY; // look up to two weeks ahead

// Pre-filled from the user's agreed weekly plan ("Home week").
// days: 0 = Sunday … 6 = Saturday
export const DEFAULT_RULES = {
  windows: [
    { id: "am", label: "Morning own work", days: [1, 2, 3, 4, 5], start: "06:00", end: "07:15", enabled: true },
    { id: "pm", label: "Evening own work", days: [1, 2, 3, 4, 5], start: "20:30", end: "21:30", enabled: true },
    { id: "sat", label: "Saturday – School of AI", days: [6], start: "06:00", end: "07:15", enabled: true },
    { id: "lunch", label: "Optional lunch", days: [2, 4], start: "12:00", end: "13:00", enabled: false },
  ],
  honorExactTimes: true, // "at 7pm tomorrow" is booked as asked, even outside the windows
  minPieceMinutes: 30, // smallest chunk when a long task has to be split
};

export function toLocalISO(d) {
  const date = new Date(d);
  const off = -date.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:00${sign}${pad(off / 60)}:${pad(off % 60)}`
  );
}

const alignUp = (t) => Math.ceil(t / STEP) * STEP;

function parseTime(v) {
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
}

function atClock(dayStart, hhmm) {
  const [h, m] = String(hhmm).split(":").map(Number);
  const d = new Date(dayStart);
  d.setHours(h || 0, m || 0, 0, 0);
  return d.getTime();
}

/** The allowed [start, end) intervals between `from` and `to`, from the enabled rule windows. */
export function allowedSegments(rules, from, to) {
  const windows = (rules?.windows || []).filter((w) => w.enabled && w.days?.length);
  const segs = [];
  const cur = new Date(from);
  cur.setHours(0, 0, 0, 0);
  for (; cur.getTime() < to; cur.setDate(cur.getDate() + 1)) {
    const d = cur.getTime();
    const weekday = cur.getDay();
    for (const w of windows) {
      if (!w.days.includes(weekday)) continue;
      let s = atClock(d, w.start);
      let e = atClock(d, w.end);
      if (e <= s) e += DAY; // window crossing midnight
      s = Math.max(s, from);
      e = Math.min(e, to);
      if (e > s) segs.push({ start: s, end: e });
    }
  }
  segs.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const s of segs) {
    const last = merged[merged.length - 1];
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else merged.push({ ...s });
  }
  return merged;
}

/** Earliest start >= from such that [start, start+dur) avoids busy and ends by `to`. */
export function findSlot(busy, from, to, dur) {
  let candidate = from;
  const sorted = busy.filter((b) => b.end > from).sort((a, b) => a.start - b.start);
  for (const b of sorted) {
    if (b.start >= candidate + dur) break; // fits before this busy block
    if (b.end > candidate) candidate = alignUp(b.end);
  }
  return candidate + dur <= to ? candidate : null;
}

function isFree(busy, start, end) {
  return !busy.some((b) => b.start < end && b.end > start);
}

function slotInSegments(busy, segs, dur) {
  for (const seg of segs) {
    const s = findSlot(busy, seg.start, seg.end, dur);
    if (s !== null) return s;
  }
  return null;
}

/** Free sub-intervals of the segments, in time order. */
function freePieces(busy, segs) {
  const out = [];
  const sorted = [...busy].sort((a, b) => a.start - b.start);
  for (const seg of segs) {
    let cursor = seg.start;
    for (const b of sorted) {
      if (b.end <= cursor || b.start >= seg.end) continue;
      if (b.start > cursor) out.push({ start: cursor, end: b.start });
      cursor = Math.max(cursor, alignUp(b.end));
    }
    if (cursor < seg.end) out.push({ start: cursor, end: seg.end });
  }
  return out;
}

/** Splits `dur` across free pieces (each piece >= minPiece, or the remainder). */
function splitInSegments(busy, segs, dur, minPiece) {
  const parts = [];
  let remaining = dur;
  for (const p of freePieces(busy, segs)) {
    const len = p.end - p.start;
    if (len < Math.min(minPiece, remaining)) continue;
    const take = Math.min(len, remaining);
    parts.push({ start: p.start, end: p.start + take });
    remaining -= take;
    if (remaining <= 0) return parts;
  }
  return null;
}

/**
 * tasks: [{title, durationMinutes, deadline, preferredStart, preferredEnd, exactTime, notes}]
 * busy:  [{start, end}] epoch ms
 * rules: see DEFAULT_RULES
 * Returns [{...task, parts: [{start, end}], start, end, status, reason}]
 *   status: "exact" | "preferred" | "free" | "split" | "late" | "conflict"
 */
export function scheduleTasks(tasks, busy, now = Date.now(), rules = DEFAULT_RULES) {
  const taken = busy.map((b) => ({ ...b }));
  const earliest = alignUp(now);
  const minPiece = (rules?.minPieceMinutes || 30) * MIN;
  const ordered = [...tasks].sort(
    (a, b) => (parseTime(a.deadline) ?? Infinity) - (parseTime(b.deadline) ?? Infinity)
  );

  return ordered.map((task) => {
    const dur = task.durationMinutes * MIN;
    const deadline = parseTime(task.deadline);
    const prefStart = parseTime(task.preferredStart);
    const prefEnd = parseTime(task.preferredEnd);
    const horizon = earliest + HORIZON;
    let parts = null;
    let status = "free";
    let reason = "";
    const one = (s) => (s === null ? null : [{ start: s, end: s + dur }]);

    // 1) An exact time the user asked for ("at 7pm tomorrow").
    if (task.exactTime && prefStart !== null && prefStart >= now && rules?.honorExactTimes !== false) {
      if (isFree(taken, prefStart, prefStart + dur)) {
        parts = one(prefStart);
        status = "exact";
      } else {
        reason = "The time you asked for is taken, so I used your next work window.";
      }
    }

    // 2) The preferred part of day ("tomorrow evening"), but only inside work windows.
    if (!parts && prefStart !== null && !task.exactTime) {
      const from = Math.max(prefStart, earliest);
      const to = Math.max(prefEnd ?? 0, prefStart + dur);
      parts = one(slotInSegments(taken, allowedSegments(rules, from, to), dur));
      if (parts) status = "preferred";
      else reason = "No work window was free at the time you preferred, so I picked the next one.";
    }

    // 3) Next work window before the deadline, starting from the preferred day if there was one.
    const to = deadline ?? horizon;
    if (!parts) {
      for (const from of prefStart !== null && prefStart > earliest ? [alignUp(prefStart), earliest] : [earliest]) {
        parts = one(slotInSegments(taken, allowedSegments(rules, from, to), dur));
        if (parts) break;
      }
    }

    // 4) Too long for one window: split it across several windows before the deadline.
    if (!parts) {
      parts = splitInSegments(taken, allowedSegments(rules, earliest, to), dur, minPiece);
      if (parts) {
        status = "split";
        reason = `Split into ${parts.length} sessions to fit your work windows.`;
      }
    }

    // 5) Nothing before the deadline: next work window after it (flagged).
    if (!parts && deadline !== null) {
      const segs = allowedSegments(rules, earliest, horizon);
      parts = one(slotInSegments(taken, segs, dur)) || splitInSegments(taken, segs, dur, minPiece);
      if (parts) {
        status = "late";
        reason = "⚠ No work window was free before the deadline, so this is booked after it. Move it if you need to.";
      }
    }

    // 6) No windows at all: book at the earliest sensible time and flag it.
    if (!parts) {
      const s = prefStart !== null ? Math.max(prefStart, earliest) : earliest;
      parts = [{ start: s, end: s + dur }];
      status = "conflict";
      reason = "⚠ No free work window in the next two weeks, so this was booked outside your rules.";
    }

    for (const p of parts) taken.push(p);
    return { ...task, parts, start: parts[0].start, end: parts[parts.length - 1].end, status, reason };
  });
}
