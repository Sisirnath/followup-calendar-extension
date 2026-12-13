// Grades one model answer against a case's "expect" block. Pure, so it is unit-tested.
// Dates are compared in the process's local time zone (run.js sets TZ to the case set's zone).

const pad = (n) => String(n).padStart(2, "0");
const localDate = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const localMinute = (iso) => { const d = new Date(iso); return `${localDate(iso)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export function grade(tasks, expect) {
  const fails = [];
  const [lo, hi] = Array.isArray(expect.count) ? expect.count : [expect.count, expect.count];
  if (tasks.length < lo || tasks.length > hi) fails.push(`expected ${lo === hi ? lo : `${lo}–${hi}`} task(s), got ${tasks.length}`);
  if (expect.totalMinutes != null) {
    const total = tasks.reduce((a, t) => a + t.durationMinutes, 0);
    if (total !== expect.totalMinutes) fails.push(`expected ${expect.totalMinutes} min in total, got ${total}`);
  }

  const used = new Set();
  for (const e of expect.tasks || []) {
    const re = new RegExp(e.match, "i");
    const i = tasks.findIndex((t, k) => !used.has(k) && re.test(t.title));
    if (i < 0) { fails.push(`no task matching /${e.match}/`); continue; }
    used.add(i);
    const t = tasks[i];
    const name = `"${t.title}"`;
    if (e.minutes && (t.durationMinutes < e.minutes[0] || t.durationMinutes > e.minutes[1])) {
      fails.push(`${name}: ${t.durationMinutes} min, expected ${e.minutes[0] === e.minutes[1] ? e.minutes[0] : e.minutes.join("–")}`);
    }
    if (e.deadlineDate && (!t.deadline || localDate(t.deadline) !== e.deadlineDate)) {
      fails.push(`${name}: deadline ${t.deadline || "none"}, expected ${e.deadlineDate}`);
    }
    if (e.deadlineOnOrBefore && (!t.deadline || localDate(t.deadline) > e.deadlineOnOrBefore)) {
      fails.push(`${name}: deadline ${t.deadline || "none"}, expected on/before ${e.deadlineOnOrBefore}`);
    }
    if (e.exactTime != null && t.exactTime !== e.exactTime) fails.push(`${name}: exactTime ${t.exactTime}, expected ${e.exactTime}`);
    if (e.start && (!t.preferredStart || localMinute(t.preferredStart) !== e.start)) {
      fails.push(`${name}: start ${t.preferredStart || "none"}, expected ${e.start}`);
    }
    if (e.startDate && (!t.preferredStart || localDate(t.preferredStart) !== e.startDate)) {
      fails.push(`${name}: start ${t.preferredStart || "none"}, expected on ${e.startDate}`);
    }
    if (e.startHourMin != null && (!t.preferredStart || new Date(t.preferredStart).getHours() < e.startHourMin)) {
      fails.push(`${name}: start ${t.preferredStart || "none"}, expected ${e.startHourMin}:00 or later`);
    }
  }
  return { pass: fails.length === 0, fails };
}
