import { test } from "node:test";
import assert from "node:assert/strict";
import { scheduleTasks, findSlot, allowedSegments, DEFAULT_RULES } from "../src/scheduler.js";

// "Any time" rules so the original tests keep checking the free-slot logic on its own.
const ANY = { windows: [{ id: "all", days: [0,1,2,3,4,5,6], start: "00:00", end: "24:00", enabled: true }], honorExactTimes: true, minPieceMinutes: 30 };

const H = 3600e3, M = 60e3;
const base = new Date(2026, 11, 7, 10, 0).getTime(); // Mon 10:00 local
const at = (h, m = 0, dayOffset = 0) => new Date(2026, 11, 7 + dayOffset, h, m).getTime();
const iso = (t) => new Date(t).toISOString();

test("findSlot skips over busy blocks and aligns to 15 min", () => {
  const busy = [{ start: at(10), end: at(10, 50) }, { start: at(11, 30), end: at(12) }];
  assert.equal(findSlot(busy, at(10), at(18), 30 * M), at(11));
  assert.equal(findSlot(busy, at(10), at(18), 60 * M), at(12));
  assert.equal(findSlot(busy, at(10), at(11, 30), 60 * M), null);
});

test("exact preferred time is honoured when free", () => {
  const [r] = scheduleTasks([{ title: "HW", durationMinutes: 120, preferredStart: iso(at(19, 0, 1)), preferredEnd: iso(at(21, 0, 1)) }], [], base, ANY);
  assert.equal(r.status, "preferred");
  assert.equal(r.start, at(19, 0, 1));
  assert.equal(r.end, at(21, 0, 1));
});

test("preferred window busy -> next free slot inside window", () => {
  const busy = [{ start: at(18), end: at(19, 10) }];
  const [r] = scheduleTasks([{ title: "Read", durationMinutes: 60, preferredStart: iso(at(18)), preferredEnd: iso(at(22)) }], busy, base, ANY);
  assert.equal(r.status, "preferred");
  assert.equal(r.start, at(19, 15));
});

test("preferred window fully busy -> falls back before deadline", () => {
  const busy = [{ start: at(18), end: at(22) }];
  const [r] = scheduleTasks([{ title: "Lab", durationMinutes: 60, preferredStart: iso(at(18)), preferredEnd: iso(at(22)), deadline: iso(at(23, 59, 2)) }], busy, base, ANY);
  assert.equal(r.status, "free");
  assert.ok(r.start >= at(22) && r.end <= at(23, 59, 2));
  assert.match(r.reason, /preferred/);
});

test("no preference -> earliest free slot from now; tasks don't overlap each other", () => {
  const rs = scheduleTasks([
    { title: "A", durationMinutes: 30 },
    { title: "B", durationMinutes: 30 },
  ], [{ start: at(10), end: at(11) }], at(10, 5), ANY);
  assert.equal(rs[0].start, at(11));
  assert.equal(rs[1].start, at(11, 30));
});

test("tasks are ordered by deadline", () => {
  const rs = scheduleTasks([
    { title: "Later", durationMinutes: 60, deadline: iso(at(23, 0, 3)) },
    { title: "Sooner", durationMinutes: 60, deadline: iso(at(23, 0, 1)) },
  ], [], base, ANY);
  assert.equal(rs[0].title, "Sooner");
  assert.equal(rs[0].start, at(10));
  assert.equal(rs[1].start, at(11));
});

test("no free slot before deadline -> next free slot after it, flagged as late", () => {
  const busy = [{ start: at(10), end: at(12) }];
  const [r] = scheduleTasks([{ title: "Urgent", durationMinutes: 60, deadline: iso(at(12)) }], busy, base, ANY);
  assert.equal(r.status, "late");
  assert.equal(r.start, at(12));
  assert.equal(r.end - r.start, H);
});

test("no work windows at all -> booked and flagged as conflict", () => {
  const [r] = scheduleTasks([{ title: "X", durationMinutes: 60 }], [], base, { windows: [] });
  assert.equal(r.status, "conflict");
});

test("preferred time in the past is moved to now or later", () => {
  const [r] = scheduleTasks([{ title: "X", durationMinutes: 30, preferredStart: iso(at(8)), preferredEnd: iso(at(8, 30)) }], [], base, ANY);
  assert.ok(r.start >= base);
});

// ---------- Work-window rules (pre-filled plan) ----------
// 2026-12-07 is a Monday. Windows: Mon–Fri 06:00–07:15 and 20:30–21:30, Sat 06:00–07:15.

test("allowedSegments lists only enabled windows on the right days", () => {
  const segs = allowedSegments(DEFAULT_RULES, at(0), at(0, 0, 1));
  assert.deepEqual(segs, [{ start: at(6), end: at(7, 15) }, { start: at(20, 30), end: at(21, 30) }]);
  const sun = allowedSegments(DEFAULT_RULES, at(0, 0, 6), at(0, 0, 7)); // Sunday
  assert.equal(sun.length, 0);
});

test("free calendar at 22:45 is NOT used – next work window instead", () => {
  const fri2140 = at(21, 40, 4); // Friday 21:40
  const rs = scheduleTasks([
    { title: "Watch episode", durationMinutes: 60 },
    { title: "Write sentences", durationMinutes: 30 },
  ], [], fri2140, DEFAULT_RULES);
  assert.equal(rs[0].start, at(6, 0, 5)); // Saturday 06:00
  assert.equal(rs[1].start, at(6, 0, 7)); // Sat 07:00–07:15 too short -> Monday 06:00
  for (const r of rs) assert.equal(r.parts.length, 1);
});

test("'tomorrow evening' lands in the 20:30 window", () => {
  const [r] = scheduleTasks([{ title: "Read", durationMinutes: 45, preferredStart: iso(at(18, 0, 1)), preferredEnd: iso(at(22, 0, 1)) }], [], base, DEFAULT_RULES);
  assert.equal(r.status, "preferred");
  assert.equal(r.start, at(20, 30, 1));
});

test("an exact time is honoured even outside the windows", () => {
  const [r] = scheduleTasks([{ title: "Call", durationMinutes: 30, preferredStart: iso(at(19, 0, 1)), preferredEnd: iso(at(19, 30, 1)), exactTime: true }], [], base, DEFAULT_RULES);
  assert.equal(r.status, "exact");
  assert.equal(r.start, at(19, 0, 1));
});

test("exact times can be switched off in the rules", () => {
  const rules = { ...DEFAULT_RULES, honorExactTimes: false };
  const [r] = scheduleTasks([{ title: "Call", durationMinutes: 30, preferredStart: iso(at(19, 0, 1)), exactTime: true }], [], base, rules);
  assert.notEqual(r.start, at(19, 0, 1));
});

test("a 2-hour task is split across work windows", () => {
  const [r] = scheduleTasks([{ title: "Essay", durationMinutes: 120, deadline: iso(at(23, 0, 3)) }], [], base, DEFAULT_RULES);
  assert.equal(r.status, "split");
  assert.ok(r.parts.length >= 2);
  const total = r.parts.reduce((n, p) => n + (p.end - p.start), 0);
  assert.equal(total, 120 * M);
  assert.equal(r.parts[0].start, at(20, 30)); // today's evening window first
});

test("no window before the deadline -> booked after it and flagged", () => {
  const [r] = scheduleTasks([{ title: "Quick", durationMinutes: 30, deadline: iso(at(15)) }], [], base, DEFAULT_RULES);
  assert.equal(r.status, "late");
  assert.equal(r.start, at(20, 30));
  assert.match(r.reason, /deadline/);
});

test("busy meetings inside a window are respected", () => {
  const busy = [{ start: at(20, 30), end: at(21) }];
  const [r] = scheduleTasks([{ title: "T", durationMinutes: 30 }], busy, base, DEFAULT_RULES);
  assert.equal(r.start, at(21));
});

test("a whole-day preference is booked on that day, inside a work window", () => {
  // Wed, two days ahead: without the preference this would be booked on Mon evening.
  const [r] = scheduleTasks([{ title: "Review", durationMinutes: 60, preferredStart: iso(at(0, 0, 2)), preferredEnd: iso(at(23, 59, 2)) }], [], base, DEFAULT_RULES);
  assert.equal(r.status, "preferred");
  assert.equal(r.start, at(6, 0, 2));
});

test("'tomorrow morning' (05:00–12:00) is booked in the morning work window, not the evening one", () => {
  const [r] = scheduleTasks([{ title: "Read", durationMinutes: 30, preferredStart: iso(at(5, 0, 1)), preferredEnd: iso(at(12, 0, 1)) }], [], base, DEFAULT_RULES);
  assert.equal(r.status, "preferred");
  assert.equal(r.start, at(6, 0, 1));
});
