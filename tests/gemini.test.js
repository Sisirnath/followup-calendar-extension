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
