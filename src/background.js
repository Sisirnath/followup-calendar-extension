// Background service worker: checks the calendar once a minute and opens the FollowUp window
//  1) in the morning, to ask which of today's meetings need a follow-up,
//  2) at the first meeting, if the morning question was ignored,
//  3) right after each selected meeting ends.

import { isSignedIn, fetchTodaysMeetings } from "./calendar.js";
import { getSettings, getDay, saveDay } from "./storage.js";

const TICK = "followup-tick";
const REFRESH_EVERY_MS = 10 * 60 * 1000;
const STALE_AFTER_MS = 4 * 60 * 60 * 1000; // don't prompt for meetings that ended >4h ago

chrome.runtime.onInstalled.addListener(() => setup());
chrome.runtime.onStartup.addListener(() => setup());

async function setup() {
  await chrome.alarms.create(TICK, { periodInMinutes: 1, delayInMinutes: 0.1 });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === TICK) tick().catch((e) => console.warn("FollowUp tick failed:", e));
});

chrome.notifications.onClicked.addListener(async (id) => {
  chrome.notifications.clear(id);
  if (id.startsWith("capture:")) await openWindow("capture");
  else await openWindow("today");
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "refresh") {
    refreshEvents(true)
      .then((day) => sendResponse({ ok: true, day }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true; // async response
  }
  if (msg?.type === "tick") {
    tick().then(() => sendResponse({ ok: true }));
    return true;
  }
});

async function refreshEvents(force = false) {
  const day = await getDay();
  if (!force && Date.now() - day.lastFetch < REFRESH_EVERY_MS) return day;
  day.events = await fetchTodaysMeetings();
  day.lastFetch = Date.now();
  return saveDay(day);
}

function minutesOfDay(hhmm) {
  const [h, m] = String(hhmm || "08:00").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

async function tick() {
  if (!(await isSignedIn())) {
    chrome.action.setBadgeText({ text: "!" });
    chrome.action.setBadgeBackgroundColor({ color: "#d93025" });
    return;
  }
  const settings = await getSettings();
  const day = await refreshEvents();
  updateBadge(day);
  const now = Date.now();
  const nowDate = new Date(now);
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
  const upcoming = day.events.filter((e) => new Date(e.end).getTime() > now);

  // 1) Morning question (first tick after morning time, i.e. also when Chrome opens later).
  if (!day.confirmed && !day.morningShown && nowMinutes >= minutesOfDay(settings.morningTime) && upcoming.length) {
    day.morningShown = true;
    await saveDay(day);
    notify("morning", "Today's meetings", `You have ${upcoming.length} meeting(s) today. Which ones need a follow-up?`);
    await openWindow("today", { reason: "morning" });
    return;
  }

  // 2) Ignored? Ask again when the first meeting starts.
  const first = day.events[0];
  if (!day.confirmed && !day.firstMeetingShown && first && new Date(first.start).getTime() <= now) {
    day.firstMeetingShown = true;
    await saveDay(day);
    await openWindow("today", { reason: "first" });
    return;
  }

  // 3) Post-meeting follow-ups for selected meetings.
  let newlyQueued = [];
  for (const ev of day.events) {
    if (!day.selected[ev.id] || day.status[ev.id]) continue;
    const ended = new Date(ev.end).getTime();
    if (ended > now) continue;
    const snoozedUntil = day.snoozed[ev.id];
    if (snoozedUntil) {
      if (snoozedUntil > now) continue;
      delete day.snoozed[ev.id];
    } else if (day.prompted[ev.id] || now - ended > STALE_AFTER_MS) {
      continue;
    }
    day.prompted[ev.id] = true;
    if (!day.pending.includes(ev.id)) day.pending.push(ev.id);
    newlyQueued.push(ev);
  }

  updateBadge(day);
  await saveDay(day);

  if (newlyQueued.length) {
    const ev = newlyQueued[0];
    notify(`capture:${ev.id}`, `"${ev.title}" just ended`, "Any actions to schedule? Click to add them.");
    await openWindow("capture");
  }
}

function updateBadge(day) {
  const n = day.pending.length;
  chrome.action.setBadgeText({ text: n ? String(n) : "" });
  chrome.action.setBadgeBackgroundColor({ color: "#1a73e8" });
}

function notify(id, title, message) {
  chrome.notifications.create(id, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/icon128.png"),
    title,
    message,
    priority: 2,
  });
}

/** Opens (or reuses) a small FollowUp window. */
async function openWindow(view, params = {}) {
  const url = chrome.runtime.getURL(`app.html?${new URLSearchParams({ view, mode: "window", ...params })}`);
  const { windowId } = await chrome.storage.session.get("windowId");
  if (windowId) {
    try {
      const win = await chrome.windows.get(windowId, { populate: true });
      const tab = win.tabs?.[0];
      if (tab) {
        // Don't yank a capture form away while the user is typing in it.
        const busyCapturing = tab.url?.includes("view=capture") && view === "today";
        if (!busyCapturing) await chrome.tabs.update(tab.id, { url });
        await chrome.windows.update(windowId, { focused: true, drawAttention: true });
        return;
      }
    } catch {
      /* window was closed */
    }
  }
  const win = await chrome.windows.create({ url, type: "popup", width: 440, height: 680, focused: true });
  await chrome.storage.session.set({ windowId: win.id });
}
