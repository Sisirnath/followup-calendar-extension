// Turns free text ("Math HW ch.5, ~2 hrs, due Thu, do it tonight") into structured tasks.
// Only what you type, the meeting title and the current date/time/time zone are sent to Gemini.

import { toLocalISO } from "./scheduler.js";
import { streamChat } from "./llm.js";
import { validateReply } from "./validate.js";

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

export const SCHEMA = {
  type: "OBJECT",
  properties: {
    tasks: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          title: { type: "STRING", description: "Short task name, e.g. 'Math HW – chapter 5'" },
          durationMinutes: { type: "INTEGER", description: "How long the task takes, in minutes" },
          deadline: { type: "STRING", nullable: true, description: "Latest time it must be finished, ISO 8601 with offset" },
          preferredStart: { type: "STRING", nullable: true, description: "Earliest time the user wants to start, ISO 8601 with offset" },
          preferredEnd: { type: "STRING", nullable: true, description: "Latest time the user wants to finish within their preferred window, ISO 8601 with offset" },
          exactTime: { type: "BOOLEAN", description: "true only if the user named a specific clock time to start (e.g. 'at 7pm')" },
          notes: { type: "STRING", nullable: true, description: "Any extra detail worth keeping in the calendar event" },
        },
        required: ["title", "durationMinutes"],
      },
    },
  },
  required: ["tasks"],
};

export function buildPrompt({ text, meetingTitle, meetingStart, meetingEnd, now, timeZone }) {
  const mStart = meetingStart ? new Date(meetingStart) : null;
  const mEnd = meetingEnd ? new Date(meetingEnd) : null;
  const mDur = mStart && mEnd ? Math.round((mEnd - mStart) / 60000) : null;
  const weekday = now.toLocaleDateString("en-US", { weekday: "long", timeZone });
  return `You extract follow-up tasks from a note the user wrote right after a meeting or class.

Context:
- Meeting/class that just ended: "${meetingTitle || "unknown"}"
- That meeting ran ${mStart ? toLocalISO(mStart) : "?"} to ${mEnd ? toLocalISO(mEnd) : "?"}${mDur ? ` (${mDur} minutes)` : ""}
- Current local time: ${toLocalISO(now)} (${weekday}), time zone ${timeZone}

Rules:
- Return one task per distinct action item. Ignore chit-chat.
- durationMinutes, in this order of priority:
  1. The duration the user states ("2 hrs", "45 min", "2 x 45 min" = 90).
  2. If the task IS the meeting/class itself (e.g. "reschedule this", "redo this session", "catch up on
     this class", "listen to it again", "it", "this session") -> use the meeting's own length
     (${mDur ?? "unknown"} minutes). Never shorten it.
  3. Otherwise a realistic estimate for that kind of task (not a minimum by default).
- deadline: when it is due ("due Thursday" = Thursday 23:59 local unless a time is given). null if not mentioned.
- preferredStart / preferredEnd: WHEN the user wants to work on it.
  * Exact time ("at 7pm tomorrow") -> preferredStart = that time, preferredEnd = preferredStart + duration,
    exactTime = true. In every other case exactTime = false.
  * Part of day ("tonight", "Saturday morning") -> a window: morning 08:00–12:00, afternoon 12:00–17:00,
    evening/tonight 18:00–22:00, on the right date.
  * Not mentioned -> both null.
- Resolve relative dates ("tomorrow", "next Monday", "this weekend") from the current local time above.
- All times must be full ISO 8601 with the UTC offset of the user's time zone, e.g. 2026-12-08T19:00:00-05:00.
- Keep titles short; mention the course/meeting if it helps (e.g. "Physics lab report").

User's note:
"""${text}"""`;
}

/**
 * Stream the model's answer, validate it, and retry ONCE with the validation errors if it fails.
 * Returns the tasks plus metrics (used by the benchmark in bench/run.js).
 */
export async function extractTasks({ provider, text, meetingTitle, meetingStart, meetingEnd, now = new Date(), timeZone, onText, onRetry }) {
  const prompt = buildPrompt({ text, meetingTitle, meetingStart, meetingEnd, now, timeZone });
  const messages = [{ role: "user", text: prompt }];
  const calls = [];

  let reply = await streamChat(provider, messages, SCHEMA, onText);
  calls.push(reply);
  let check = validateReply(reply.text);
  const firstPass = check;

  if (!check.ok) {
    onRetry?.(check.errors);
    messages.push(
      { role: "model", text: reply.text },
      { role: "user", text: `Your reply failed validation:\n- ${check.errors.join("\n- ")}\n\nReturn the corrected JSON object only, following the same schema and rules.` },
    );
    reply = await streamChat(provider, messages, SCHEMA, onText);
    calls.push(reply);
    check = validateReply(reply.text);
  }

  const metrics = {
    attempts: calls.length,
    firstPassJsonValid: firstPass.jsonValid,
    firstPassValid: firstPass.ok,
    finalValid: check.ok,
    errors: check.ok ? [] : check.errors,
    firstErrors: firstPass.errors,
    inputTokens: calls.reduce((a, c) => a + c.inputTokens, 0),
    outputTokens: calls.reduce((a, c) => a + c.outputTokens, 0),
    ttftMs: calls[0].ttftMs,
    latencyMs: calls.reduce((a, c) => a + c.latencyMs, 0),
    modelVersion: calls.at(-1).modelVersion,
    raw: reply.text,
  };
  if (!check.ok) {
    const err = new Error(`The AI's answer still didn't pass validation after one retry: ${check.errors[0]}`);
    err.metrics = metrics;
    throw err;
  }
  return { tasks: normalise(check.value.tasks), metrics };
}

function normalise(tasks) {
  return tasks.map((t) => ({
    title: t.title.trim().slice(0, 120),
    durationMinutes: t.durationMinutes,
    deadline: t.deadline || null,
    preferredStart: t.preferredStart || null,
    preferredEnd: t.preferredEnd || null,
    exactTime: t.exactTime === true,
    notes: t.notes || "",
  }));
}

/** Used by the extension: Gemini, streaming, validated. */
export async function parseTasks({ apiKey, model, onText, onRetry, ...rest }) {
  const { tasks } = await extractTasks({ provider: { kind: "gemini", apiKey, model }, onText, onRetry, ...rest });
  return tasks;
}

/** Small call used by the Settings "Test" button. */
export async function testKey(apiKey, model) {
  const res = await fetch(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Reply with the word OK." }] }] }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Gemini error ${res.status}`);
  return true;
}
