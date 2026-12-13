// Google Calendar access. Uses two narrow scopes (see manifest.json):
//  - calendar.events.readonly : READ your events (to list today's meetings and find free time)
//  - calendar.app.created     : create & manage ONLY the "FollowUp Tasks" calendar this extension makes
// It can never edit or delete your existing meetings.

import { GOOGLE_CLIENT_ID, GOOGLE_SCOPES } from "./config.js";
import { extractJoin } from "./meetings.js";

const API = "https://www.googleapis.com/calendar/v3";
const FOLLOWUP_CALENDAR_NAME = "FollowUp Tasks";
export const TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

// ---- Sign-in (same pattern as the Trello extension: chrome.identity.launchWebAuthFlow) ----
// Works in Chrome and Microsoft Edge. Google returns a short-lived (1 hour) access token;
// when it expires we silently ask Google for a new one (no window, no click) while you stay
// signed in to Google in this browser.

export function redirectUrl() {
  return chrome.identity.getRedirectURL(); // https://<extension-id>.chromiumapp.org/
}

async function runAuthFlow(interactive) {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", GOOGLE_CLIENT_ID);
  url.searchParams.set("response_type", "token");
  url.searchParams.set("redirect_uri", redirectUrl());
  url.searchParams.set("scope", GOOGLE_SCOPES.join(" "));
  url.searchParams.set("include_granted_scopes", "true");
  if (!interactive) url.searchParams.set("prompt", "none");

  const responseUrl = await chrome.identity.launchWebAuthFlow({
    url: url.toString(),
    interactive,
    ...(interactive ? {} : { abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 10000 }),
  });
  const p = new URLSearchParams(new URL(responseUrl).hash.slice(1));
  if (p.get("error")) throw new Error(p.get("error"));
  const token = p.get("access_token");
  if (!token) throw new Error("Google didn't return an access token");
  const granted = (p.get("scope") || "").split(" ");
  const missing = GOOGLE_SCOPES.filter((s) => !granted.includes(s));
  if (missing.length) throw new Error("Please tick both calendar permissions on Google's page and try again.");
  const expiresAt = Date.now() + (Number(p.get("expires_in")) || 3600) * 1000;
  await chrome.storage.local.set({ googleAuth: { token, expiresAt }, googleConnected: true });
  return token;
}

export async function getToken(interactive = false) {
  const { googleAuth, googleConnected } = await chrome.storage.local.get(["googleAuth", "googleConnected"]);
  if (googleAuth?.token && googleAuth.expiresAt - 60_000 > Date.now()) return googleAuth.token;
  if (!interactive && !googleConnected) throw new Error("Not signed in");
  try {
    return await runAuthFlow(interactive);
  } catch (e) {
    if (!interactive) {
      // Silent refresh failed (e.g. signed out of Google) – ask the user to connect again.
      await chrome.storage.local.set({ googleConnected: false });
      await chrome.storage.local.remove("googleAuth");
    }
    throw e;
  }
}

async function clearToken() {
  await chrome.storage.local.remove("googleAuth");
}

export async function isSignedIn() {
  const { googleConnected } = await chrome.storage.local.get("googleConnected");
  return !!googleConnected;
}

export async function signIn() {
  await clearToken();
  return getToken(true);
}

export async function signOut() {
  const { googleAuth } = await chrome.storage.local.get("googleAuth");
  if (googleAuth?.token) {
    // Revoke at Google so the grant disappears from your account too.
    await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `token=${encodeURIComponent(googleAuth.token)}`,
    }).catch(() => {});
  }
  await chrome.storage.local.remove(["googleAuth", "followupCalendarId"]);
  await chrome.storage.local.set({ googleConnected: false });
}

async function api(path, { method = "GET", body, query } = {}, retried = false) {
  const token = await getToken(false);
  const url = new URL(API + path);
  if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && !retried) {
    await clearToken();
    return api(path, { method, body, query }, true);
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Calendar API error ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function listEvents(calendarId, timeMin, timeMax) {
  const items = [];
  let pageToken;
  do {
    const data = await api(`/calendars/${encodeURIComponent(calendarId)}/events`, {
      query: {
        timeMin: timeMin.toISOString(),
        timeMax: timeMax.toISOString(),
        singleEvents: "true",
        orderBy: "startTime",
        maxResults: "250",
        pageToken,
      },
    });
    items.push(...(data.items || []));
    pageToken = data.nextPageToken;
  } while (pageToken);
  return items;
}

function isDeclinedByMe(ev) {
  return (ev.attendees || []).some((a) => a.self && a.responseStatus === "declined");
}

function isMeeting(ev) {
  if (ev.status === "cancelled") return false;
  if (!ev.start?.dateTime || !ev.end?.dateTime) return false; // all-day events
  if (isDeclinedByMe(ev)) return false;
  const type = ev.eventType || "default";
  return type === "default" || type === "fromGmail";
}

/** Today's timed meetings on your primary calendar. */
export async function fetchTodaysMeetings(now = new Date()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  const items = await listEvents("primary", start, end);
  return items.filter(isMeeting).map((ev) => {
    const join = extractJoin(ev);
    return {
      id: ev.id,
      title: ev.summary || "(No title)",
      start: ev.start.dateTime,
      end: ev.end.dateTime,
      joinUrl: join?.url || null,
      joinProvider: join?.provider || "",
      htmlLink: ev.htmlLink || null,
    };
  });
}

/** Busy intervals across your primary calendar and the FollowUp Tasks calendar. */
export async function fetchBusy(timeMin, timeMax) {
  const calIds = ["primary"];
  const followupId = await ensureFollowupCalendar();
  calIds.push(followupId);
  const busy = [];
  for (const id of calIds) {
    const items = await listEvents(id, timeMin, timeMax);
    for (const ev of items) {
      if (ev.status === "cancelled" || ev.transparency === "transparent") continue;
      if (!ev.start?.dateTime || isDeclinedByMe(ev)) continue;
      busy.push({ start: new Date(ev.start.dateTime).getTime(), end: new Date(ev.end.dateTime).getTime() });
    }
  }
  return busy;
}

/** Finds (or creates) the secondary calendar where FollowUp books tasks. */
export async function ensureFollowupCalendar() {
  const { followupCalendarId } = await chrome.storage.local.get("followupCalendarId");
  if (followupCalendarId) {
    try {
      await api(`/calendars/${encodeURIComponent(followupCalendarId)}`);
      return followupCalendarId;
    } catch (e) {
      if (e.status !== 404 && e.status !== 403) throw e;
    }
  }
  const cal = await api("/calendars", {
    method: "POST",
    body: {
      summary: FOLLOWUP_CALENDAR_NAME,
      description: "Tasks booked by the FollowUp Chrome extension after your meetings and classes.",
      timeZone: TIMEZONE,
    },
  });
  await chrome.storage.local.set({ followupCalendarId: cal.id });
  return cal.id;
}

export async function createTaskEvent({ title, notes, meetingTitle, start, end, reminderMinutes }) {
  const calId = await ensureFollowupCalendar();
  const description = [notes, meetingTitle ? `From: ${meetingTitle}` : "", "Booked by FollowUp"]
    .filter(Boolean)
    .join("\n\n");
  const ev = await api(`/calendars/${encodeURIComponent(calId)}/events`, {
    method: "POST",
    body: {
      summary: `📝 ${title}`,
      description,
      start: { dateTime: new Date(start).toISOString(), timeZone: TIMEZONE },
      end: { dateTime: new Date(end).toISOString(), timeZone: TIMEZONE },
      reminders: { useDefault: false, overrides: [{ method: "popup", minutes: Number.isFinite(Number(reminderMinutes)) ? Number(reminderMinutes) : 10 }] },
    },
  });
  return { calendarEventId: ev.id, calendarId: calId, htmlLink: ev.htmlLink };
}

/** Changes a FollowUp booking's title and/or time (only works on the FollowUp Tasks calendar). */
export async function updateTaskEvent(calendarId, eventId, { title, start, end }) {
  const ev = await api(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, {
    method: "PATCH",
    body: {
      summary: `📝 ${title}`,
      start: { dateTime: new Date(start).toISOString(), timeZone: TIMEZONE },
      end: { dateTime: new Date(end).toISOString(), timeZone: TIMEZONE },
    },
  });
  return { htmlLink: ev.htmlLink };
}

/** false if the booking was deleted in Google Calendar (404/410 or status "cancelled"). */
export async function taskEventExists(calendarId, eventId) {
  try {
    const ev = await api(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`);
    return ev?.status !== "cancelled";
  } catch (e) {
    if (e.status === 404 || e.status === 410) return false;
    throw e; // network/auth problems: don't guess
  }
}

export async function deleteTaskEvent(calendarId, eventId) {
  try {
    await api(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, {
      method: "DELETE",
    });
  } catch (e) {
    if (e.status !== 404 && e.status !== 410) throw e; // already gone is fine
  }
}
