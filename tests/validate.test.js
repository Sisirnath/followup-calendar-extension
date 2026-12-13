import { test } from "node:test";
import assert from "node:assert/strict";
import { validateReply, partialTitles } from "../src/validate.js";
import { extractTasks } from "../src/gemini.js";
import { grade } from "../bench/grade.js";

const good = { tasks: [{ title: "Math HW", durationMinutes: 120, deadline: "2026-12-10T23:59:00+01:00", preferredStart: null, preferredEnd: null, exactTime: false }] };

test("accepts a correct reply", () => {
  assert.equal(validateReply(JSON.stringify(good)).ok, true);
  assert.equal(validateReply(JSON.stringify({ tasks: [] })).ok, true);
});

test("rejects broken JSON, wrong types and bad dates with readable errors", () => {
  const notJson = validateReply('{"tasks": [');
  assert.equal(notJson.jsonValid, false);

  const r = validateReply({ tasks: [{ title: "", durationMinutes: 12.5, deadline: "Thursday", extra: 1 }] });
  assert.equal(r.ok, false);
  assert.equal(r.jsonValid, true);
  const all = r.errors.join("\n");
  assert.match(all, /title must be a non-empty string/);
  assert.match(all, /durationMinutes must be a whole number/);
  assert.match(all, /deadline must be null or an ISO 8601/);
  assert.match(all, /unknown field "extra"/);

  const order = validateReply({ tasks: [{ title: "x", durationMinutes: 30, preferredStart: "2026-12-09T10:00:00+01:00", preferredEnd: "2026-12-09T09:00:00+01:00" }] });
  assert.match(order.errors.join(), /preferredEnd must be after preferredStart/);
});

test("partialTitles reads titles out of a half-streamed reply", () => {
  assert.deepEqual(partialTitles('{"tasks":[{"title":"Call \\"Anna\\"","durationMinutes":15},{"title":"Gym"'), ['Call "Anna"', "Gym"]);
});

// Fake Gemini streaming endpoint: returns each queued reply as Server-Sent Events, two chunks each.
function fakeGemini(replies) {
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body) });
    const text = replies.shift();
    const half = Math.ceil(text.length / 2);
    const events = [text.slice(0, half), text.slice(half)].map((t, i) =>
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] } }], ...(i ? { usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 } } : {}) })}\n\n`);
    return new Response(new ReadableStream({ start(c) { for (const e of events) c.enqueue(new TextEncoder().encode(e)); c.close(); } }), { status: 200 });
  };
  return calls;
}

const args = { provider: { kind: "gemini", apiKey: "test", model: "m" }, text: "note", meetingTitle: "M", now: new Date(2026, 11, 8, 10), timeZone: "Europe/Stockholm" };

test("streams, validates, and retries once with the validation error", async () => {
  const calls = fakeGemini(['{"tasks":[{"title":"HW","durationMinutes":"two hours"}]}', JSON.stringify(good)]);
  const seen = [];
  const { tasks, metrics } = await extractTasks({ ...args, onText: (t) => seen.push(t) });
  assert.equal(tasks[0].title, "Math HW");
  assert.equal(metrics.attempts, 2);
  assert.equal(metrics.firstPassValid, false);
  assert.equal(metrics.finalValid, true);
  assert.equal(metrics.inputTokens, 200);
  assert.ok(seen.length >= 4, "text arrives in pieces");
  assert.match(calls[0].url, /streamGenerateContent\?alt=sse/);
  const retry = calls[1].body.contents;
  assert.equal(retry.length, 3);
  assert.equal(retry[1].role, "model");
  assert.match(retry[2].parts[0].text, /failed validation[\s\S]*durationMinutes must be a whole number/);
});

test("gives up after one retry", async () => {
  fakeGemini(["not json", "still not json"]);
  await assert.rejects(extractTasks(args), (e) => e.metrics.attempts === 2 && /after one retry/.test(e.message));
});

test("no retry when the first answer is valid", async () => {
  const calls = fakeGemini([JSON.stringify(good)]);
  const { metrics } = await extractTasks(args);
  assert.equal(metrics.attempts, 1);
  assert.equal(calls.length, 1);
});

test("benchmark grader checks count, minutes and dates", () => {
  const expect = { count: 1, tasks: [{ match: "math", minutes: [120, 120], deadlineDate: "2026-12-10" }] };
  assert.equal(grade(good.tasks, expect).pass, true);
  const wrong = grade([{ ...good.tasks[0], durationMinutes: 60 }], expect);
  assert.equal(wrong.pass, false);
  assert.match(wrong.fails[0], /60 min, expected 120/);
});

test("a preferred window needs both ends, unless it is an exact time", () => {
  const t = { title: "x", durationMinutes: 30, preferredStart: "2026-12-09T00:00:00+01:00", preferredEnd: null, exactTime: false };
  assert.match(validateReply({ tasks: [t] }).errors.join(), /must both be set, or both be null/);
  assert.equal(validateReply({ tasks: [{ ...t, exactTime: true }] }).ok, true);
});
