// Strict check of the model's reply, run on every answer before anything is booked.
// Returns { ok, errors: [human-readable strings], value } — the errors are sent back to the
// model on the single retry, so they are written as instructions it can act on.

const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const TASK_KEYS = ["title", "durationMinutes", "deadline", "preferredStart", "preferredEnd", "exactTime", "notes"];

function checkTime(errors, where, value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !ISO_WITH_OFFSET.test(value) || Number.isNaN(Date.parse(value))) {
    errors.push(`${where} must be null or an ISO 8601 date-time with UTC offset (e.g. 2026-12-08T19:00:00+01:00), got ${JSON.stringify(value)}`);
    return null;
  }
  return Date.parse(value);
}

/** Validate a raw string (or already-parsed object) against the task schema. */
export function validateReply(raw) {
  const errors = [];
  let obj = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch (e) {
      return { ok: false, jsonValid: false, errors: [`Reply is not valid JSON (${e.message}). Return only the JSON object.`], value: null };
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { ok: false, jsonValid: true, errors: ["Top level must be an object like {\"tasks\": [...]}"], value: null };
  }
  if (!Array.isArray(obj.tasks)) {
    return { ok: false, jsonValid: true, errors: ["\"tasks\" must be an array"], value: null };
  }

  obj.tasks.forEach((t, i) => {
    const at = `tasks[${i}]`;
    if (!t || typeof t !== "object" || Array.isArray(t)) { errors.push(`${at} must be an object`); return; }
    for (const k of Object.keys(t)) if (!TASK_KEYS.includes(k)) errors.push(`${at} has unknown field "${k}"`);
    if (typeof t.title !== "string" || !t.title.trim()) errors.push(`${at}.title must be a non-empty string`);
    else if (t.title.length > 120) errors.push(`${at}.title must be at most 120 characters`);
    if (!Number.isInteger(t.durationMinutes) || t.durationMinutes < 5 || t.durationMinutes > 720) {
      errors.push(`${at}.durationMinutes must be a whole number between 5 and 720, got ${JSON.stringify(t.durationMinutes)}`);
    }
    if (t.exactTime !== undefined && typeof t.exactTime !== "boolean") errors.push(`${at}.exactTime must be true or false`);
    if (t.notes !== undefined && t.notes !== null && typeof t.notes !== "string") errors.push(`${at}.notes must be a string or null`);
    checkTime(errors, `${at}.deadline`, t.deadline);
    const ps = checkTime(errors, `${at}.preferredStart`, t.preferredStart);
    const pe = checkTime(errors, `${at}.preferredEnd`, t.preferredEnd);
    if (ps !== null && pe !== null && pe <= ps) errors.push(`${at}.preferredEnd must be after preferredStart`);
    if (t.exactTime !== true && !!t.preferredStart !== !!t.preferredEnd) {
      errors.push(`${at}: preferredStart and preferredEnd must both be set, or both be null`);
    }
    if (t.exactTime === true && !t.preferredStart) errors.push(`${at}: exactTime is true, so preferredStart is required`);
  });

  return { ok: errors.length === 0, jsonValid: true, errors, value: errors.length ? null : obj };
}

/** Pull task titles out of a half-received JSON stream, so the UI can show them as they arrive. */
export function partialTitles(text) {
  return [...text.matchAll(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => {
    try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; }
  });
}
