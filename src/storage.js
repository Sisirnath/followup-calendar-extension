// Shared state helpers. Everything lives in chrome.storage.local on this computer only.

import { DEFAULT_RULES } from "./scheduler.js";

export const DEFAULT_SETTINGS = {
  timeFormat: "24h", // "24h" | "12h"
  dateFormat: "dmy", // "dmy" (Tue 9 Dec) | "mdy" (Tue, Dec 9) | "iso" (2026-12-09)
  rules: DEFAULT_RULES,
  geminiKey: "",
  geminiModel: "gemini-flash-lite-latest", // as accurate as gemini-flash-latest in our benchmark but much faster, see RESULTS.md
  morningTime: "08:00", // when the "which meetings need follow-up?" prompt appears
  reminderMinutes: 10, // pop-up reminder before each booked task
};

export function todayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function emptyDay(date = todayKey()) {
  return {
    date,
    events: [], // [{id, title, start, end}] today's meetings (ISO strings)
    lastFetch: 0,
    selected: {}, // id -> true when the meeting needs a follow-up
    confirmed: false, // user has answered the morning question (or touched a checkbox)
    morningShown: false,
    firstMeetingShown: false,
    prompted: {}, // id -> true once the follow-up window has been opened
    status: {}, // id -> "done" | "skipped"
    snoozed: {}, // id -> epoch ms when to ask again
    pending: [], // ids waiting in the capture queue
  };
}

export async function getSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

export async function saveSettings(patch) {
  const current = await getSettings();
  const settings = { ...current, ...patch };
  await chrome.storage.local.set({ settings });
  return settings;
}

export async function getDay() {
  const { day } = await chrome.storage.local.get("day");
  const today = todayKey();
  if (!day || day.date !== today) return emptyDay(today);
  return { ...emptyDay(today), ...day };
}

export async function saveDay(day) {
  await chrome.storage.local.set({ day });
  return day;
}

/** Read-modify-write the day object. fn may mutate and/or return it. */
export async function updateDay(fn) {
  const day = await getDay();
  const result = (await fn(day)) || day;
  await saveDay(result);
  return result;
}

export async function getHistory() {
  const { history } = await chrome.storage.local.get("history");
  return history || [];
}

export async function addHistory(items) {
  const history = await getHistory();
  const next = [...items, ...history].slice(0, 30);
  await chrome.storage.local.set({ history: next });
  return next;
}

export async function updateHistory(calendarEventId, patch) {
  const history = (await getHistory()).map((h) => (h.calendarEventId === calendarEventId ? { ...h, ...patch } : h));
  await chrome.storage.local.set({ history });
  return history;
}

export async function removeHistory(calendarEventId) {
  const history = (await getHistory()).filter((h) => h.calendarEventId !== calendarEventId);
  await chrome.storage.local.set({ history });
  return history;
}
