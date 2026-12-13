import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPrompt } from "../src/gemini.js";

test("prompt tells Gemini the meeting's own length (30-min session must stay 30 min)", () => {
  const p = buildPrompt({
    text: "reschedule this session to tomorrow morning",
    meetingTitle: "Listen 2/28: Innovation is not random",
    meetingStart: new Date(2026, 11, 11, 7, 30).toISOString(),
    meetingEnd: new Date(2026, 11, 11, 8, 0).toISOString(),
    now: new Date(2026, 11, 11, 8, 5),
    timeZone: "Europe/Stockholm",
  });
  assert.match(p, /\(30 minutes\)/);
  assert.match(p, /use the meeting's own length\s+\(30 minutes\)/);
  assert.doesNotMatch(p, /15–180/);
});

test("prompt covers a day named without a time, and keeps due dates separate", () => {
  const p = buildPrompt({ text: "review slides tomorrow", meetingTitle: "M", now: new Date(2026, 11, 8, 10), timeZone: "Europe/Stockholm" });
  assert.match(p, /without a time[\s\S]*00:00 on the first day[\s\S]*23:59 on the last day/);
  assert.match(p, /"by Friday", "before Friday", or something needed for an event[\s\S]*deadline, not a preferred day/);
});

test("prompt lists real dates for the coming days", () => {
  const p = buildPrompt({ text: "x", meetingTitle: "M", now: new Date(2026, 11, 8, 10), timeZone: "Europe/Stockholm" });
  assert.match(p, /Tue 2026-12-08 \(today\), Wed 2026-12-09 \(tomorrow\), Thu 2026-12-10, Fri 2026-12-11/);
});

test("morning starts early enough to reach the user's early work windows", () => {
  const p = buildPrompt({ text: "x", meetingTitle: "M", now: new Date(2026, 11, 8, 10), timeZone: "Europe/Stockholm" });
  assert.match(p, /morning 05:00–12:00/);
});
