import { DEFAULT_SETTINGS, getSettings, saveSettings, getDay, updateDay, getHistory, addHistory, removeHistory, updateHistory } from "./src/storage.js";
import {
  isSignedIn, signIn, signOut, fetchBusy, createTaskEvent, updateTaskEvent, deleteTaskEvent, taskEventExists, TIMEZONE, redirectUrl,
} from "./src/calendar.js";
import { GOOGLE_CLIENT_ID } from "./src/config.js";

const clientIdMissing = GOOGLE_CLIENT_ID.startsWith("PASTE_");
document.querySelectorAll(".redirect-url").forEach((n) => (n.textContent = redirectUrl()));
document.querySelectorAll(".copy-redirect").forEach((b) =>
  b.addEventListener("click", async () => {
    await navigator.clipboard.writeText(redirectUrl());
    b.textContent = "Copied ✓";
  })
);
import { parseTasks, testKey } from "./src/gemini.js";
import { partialTitles } from "./src/validate.js";
import { scheduleTasks, DEFAULT_RULES } from "./src/scheduler.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const isWindow = params.get("mode") === "window";
if (isWindow) document.body.classList.add("window");

let currentView = null;
let captureId = params.get("id");

/* ---------- helpers ---------- */

let prefs = { timeFormat: "24h", dateFormat: "dmy" }; // loaded from settings at start

function fmtTime(t) {
  const d = new Date(t);
  if (prefs.timeFormat === "12h") {
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
  }
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function fmtDate(t) {
  const d = new Date(t);
  if (prefs.dateFormat === "iso") {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  const wd = d.toLocaleDateString("en-GB", { weekday: "short" });
  const mon = d.toLocaleDateString("en-GB", { month: "short" });
  return prefs.dateFormat === "mdy" ? `${wd}, ${mon} ${d.getDate()}` : `${wd} ${d.getDate()} ${mon}`;
}
function fmtWhen(t) {
  const d = new Date(t);
  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);
  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  const day = sameDay(d, today) ? "Today" : sameDay(d, tomorrow) ? "Tomorrow" : fmtDate(d);
  return `${day}, ${fmtTime(d)}`;
}
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v !== false && v !== undefined) node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null) node.append(c);
  return node;
}
function banner(html, kind = "") {
  const b = $("banner");
  if (!html) { b.hidden = true; return; }
  b.className = `banner ${kind}`;
  b.innerHTML = html;
  b.hidden = false;
}
async function setBadge(day) {
  const n = day.pending.length;
  await chrome.action.setBadgeText({ text: n ? String(n) : "" });
}
function closeOrGo(view) {
  if (isWindow) window.close();
  else show(view);
}

/* ---------- routing ---------- */

async function show(view) {
  currentView = view;
  document.querySelectorAll(".view").forEach((v) => (v.hidden = v.id !== `view-${view}`));
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === view));
  banner("");
  if (view === "today") await renderToday();
  if (view === "capture") await renderCapture();
  if (view === "settings") await renderSettings();
  if (view === "rules") await renderRules();
}
document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => show(t.dataset.view)));

$("help-rules").addEventListener("click", () => show("rules"));
$("help-version").textContent = chrome.runtime.getManifest().version;

/* ---------- TODAY ---------- */

async function renderToday() {
  const signedIn = await isSignedIn();
  document.body.classList.toggle("signed-out", !signedIn);
  $("signed-out").hidden = signedIn;
  $("connected").hidden = true;
  $("setup-help").hidden = !clientIdMissing;
  $("today-body").hidden = !signedIn;
  if (!signedIn) return;

  const settings = await getSettings();
  if (!settings.geminiKey) banner(`Add your Gemini API key in <a href="#" id="go-settings">Settings</a> so I can read your notes.`);
  $("go-settings")?.addEventListener("click", (e) => { e.preventDefault(); show("settings"); });

  let day = await getDay();
  // Older cached lists have no join links yet: reload them once.
  if (!day.lastFetch || day.events.some((e) => !("joinUrl" in e))) day = await refresh();

  const reason = params.get("reason");
  const asking = !day.confirmed || reason === "morning" || reason === "first";
  $("morning-intro").hidden = !asking;
  $("morning-actions").hidden = !asking;
  if (reason === "first") {
    $("morning-intro").querySelector("h2").textContent = "Your first meeting is starting";
  }

  const list = $("meetings");
  list.replaceChildren();
  $("no-meetings").hidden = day.events.length > 0;
  const now = Date.now();

  for (const ev of day.events) {
    const ended = new Date(ev.end).getTime() <= now;
    const st = day.status[ev.id];
    const chip = st === "done" ? el("span", { class: "chip ok" }, "Followed up")
      : st === "skipped"
        ? el("button", { class: "chip clickable", title: "Add actions after all", onclick: () => startCapture(ev.id) }, "Skipped ›")
      : day.pending.includes(ev.id)
        ? el("button", { class: "chip wait clickable", title: "Add the actions now", onclick: () => startCapture(ev.id) }, "Waiting for you ›")
      : null;
    const followNow = !st
      ? el("button", { class: "link", onclick: () => startCapture(ev.id) }, ended ? "Follow up" : "Follow up now")
      : null;

    list.append(
      el("li", { class: ended ? "past" : "" },
        el("input", {
          type: "checkbox",
          checked: !!day.selected[ev.id],
          "aria-label": `Follow up after ${ev.title}`,
          onchange: async (e) => {
            const checked = e.target.checked;
            const d2 = await updateDay((d) => {
              d.selected[ev.id] = checked;
              d.confirmed = true;
              if (!checked) {
                // Unticked: stop asking about this meeting.
                d.pending = d.pending.filter((x) => x !== ev.id);
                delete d.snoozed[ev.id];
              }
            });
            await setBadge(d2);
            if (!checked) renderToday();
          },
        }),
        el("div", {},
          ev.htmlLink
            ? el("a", { class: "title", href: ev.htmlLink, target: "_blank", title: "Open in Google Calendar" }, ev.title)
            : el("div", { class: "title" }, ev.title),
          el("div", { class: "time" }, `${fmtTime(ev.start)} – ${fmtTime(ev.end)}`)),
        el("div", { class: "side" }, joinButton(ev, now), chip || followNow)
      )
    );
  }
  await renderHistory();

  if (!syncedThisOpen) {
    syncedThisOpen = true;
    syncDeletedBookings()
      .then((changed) => { if (changed && currentView === "today") renderToday(); })
      .catch(() => {});
  }
}

const JOIN_EARLY_MS = 10 * 60 * 1000; // "Join now" lights up 10 minutes before the start

function joinButton(ev, now) {
  if (!ev.joinUrl || new Date(ev.end).getTime() <= now) return null;
  const live = new Date(ev.start).getTime() - JOIN_EARLY_MS <= now;
  return el("button", {
    class: live ? "primary small join" : "ghost small join",
    title: ev.joinUrl,
    onclick: () => joinMeeting(ev),
  }, live ? `Join ${ev.joinProvider || "now"}` : `Join ${ev.joinProvider}`.trim());
}

async function joinMeeting(ev) {
  await chrome.tabs.create({ url: ev.joinUrl, active: true });
  if (!isWindow) window.close(); // toolbar popup: get out of the way
}

async function refresh() {
  const res = await chrome.runtime.sendMessage({ type: "refresh" });
  if (!res?.ok) {
    banner(`Couldn't load your calendar: ${res?.error || "unknown error"}`, "error");
    return getDay();
  }
  return res.day;
}

async function startCapture(id) {
  await updateDay((d) => {
    d.pending = [id, ...d.pending.filter((x) => x !== id)];
    delete d.status[id]; // e.g. "Skipped" -> add actions after all
    d.selected[id] = true;
    d.confirmed = true;
  });
  captureId = id;
  show("capture");
}

// A meeting counts as "Followed up" only while at least one of its bookings still exists.
function bookingBelongsTo(h, ev) {
  return h.meetingId ? h.meetingId === ev.id : h.meeting === ev.title; // older bookings had no meetingId
}

async function resetMeetingsWithoutBookings() {
  const history = await getHistory();
  let changed = false;
  await updateDay((d) => {
    for (const ev of d.events) {
      if (d.status[ev.id] === "done" && !history.some((h) => bookingBelongsTo(h, ev))) {
        delete d.status[ev.id];
        changed = true;
      }
    }
  });
  return changed;
}

/** Drops bookings you deleted directly in Google Calendar, then resets their meetings. */
let syncedThisOpen = false;
async function syncDeletedBookings() {
  const day = await getDay();
  const history = await getHistory();
  const relevant = history.filter((h) =>
    day.events.some((ev) => day.status[ev.id] === "done" && bookingBelongsTo(h, ev))
  );
  let removed = false;
  for (const h of relevant) {
    if (!(await taskEventExists(h.calendarId, h.calendarEventId))) {
      await removeHistory(h.calendarEventId);
      removed = true;
    }
  }
  const reset = await resetMeetingsWithoutBookings();
  return removed || reset;
}

async function renderHistory() {
  const history = await getHistory();
  const ul = $("history");
  ul.replaceChildren(...history.slice(0, 8).map(historyItem));
  $("no-history").hidden = history.length > 0;
}

function durationLabel(ms) {
  const m = Math.round(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
}

const pad2 = (n) => String(n).padStart(2, "0");
const localDate = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const localClock = (t) => { const d = new Date(t); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };

function historyItem(h) {
  const li = el("li", {});
  const draw = () => li.replaceChildren(...viewRows().filter(Boolean));

  const viewRows = () => [
    el("div", { class: "h-title" }, h.title),
    el("div", { class: "h-meta" },
      `${fmtWhen(h.start)} – ${fmtTime(h.end)} (${durationLabel(h.end - h.start)})${h.meeting ? ` · from ${h.meeting}` : ""}`),
    h.reason ? el("div", { class: "h-warn" }, h.reason) : null,
    el("div", { class: "h-links" },
      el("a", { href: h.htmlLink, target: "_blank" }, "Open in Calendar"),
      el("button", { class: "link", onclick: () => li.replaceChildren(editForm()) }, "Edit"),
      el("button", { class: "link", onclick: undo }, "Undo")),
  ];

  async function undo(e) {
    e.target.disabled = true;
    try {
      await deleteTaskEvent(h.calendarId, h.calendarEventId);
      await removeHistory(h.calendarEventId);
      li.remove();
      await resetMeetingsWithoutBookings();
      if (currentView === "today") renderToday();
    } catch (err) {
      e.target.disabled = false;
      banner(`Couldn't undo: ${err.message}`, "error");
    }
  }

  function editForm() {
    const title = el("input", { type: "text", value: h.title, "aria-label": "Title" });
    const date = el("input", { type: "date", value: localDate(h.start), "aria-label": "Date" });
    const time = el("input", { type: "time", value: localClock(h.start), "aria-label": "Start time" });
    const mins = el("input", {
      type: "number", min: "5", max: "720", step: "5", "aria-label": "Duration in minutes",
      value: String(Math.round((h.end - h.start) / 60000)),
    });
    const save = el("button", {
      type: "button", class: "primary small",
      onclick: async () => {
        const start = new Date(`${date.value}T${time.value}`).getTime();
        const dur = parseInt(mins.value, 10);
        if (!title.value.trim() || !Number.isFinite(start) || !(dur >= 5)) {
          banner("Please fill in a title, date, start time and a duration of at least 5 minutes.", "error");
          return;
        }
        save.disabled = true;
        try {
          const patch = { title: title.value.trim(), start, end: start + dur * 60000, reason: "" };
          const { htmlLink } = await updateTaskEvent(h.calendarId, h.calendarEventId, patch);
          Object.assign(h, patch, { htmlLink });
          await updateHistory(h.calendarEventId, { ...patch, htmlLink });
          banner("");
          draw();
        } catch (err) {
          save.disabled = false;
          banner(`Couldn't save: ${err.message}`, "error");
        }
      },
    }, "Save");
    return el("div", { class: "edit-form" },
      title,
      el("div", { class: "edit-row" },
        el("label", {}, "Date", date),
        el("label", {}, "Start", time),
        el("label", {}, "Minutes", mins)),
      el("div", { class: "actions tight" },
        el("button", { type: "button", class: "ghost small", onclick: draw }, "Cancel"),
        save));
  }

  draw();
  return li;
}

$("btn-signin").addEventListener("click", async () => {
  try {
    await signIn();
    await refresh();
    chrome.runtime.sendMessage({ type: "tick" });
    document.body.classList.remove("signed-out");
    $("signed-out").hidden = true;
    $("connected").hidden = false;
  } catch (e) {
    const cancelled = /did not approve|canceled|cancelled|user closed/i.test(e.message);
    banner(cancelled ? "Sign-in was cancelled." : `Sign-in failed: ${e.message}`, "error");
    if (!cancelled) $("setup-help").hidden = false;
  }
});
$("btn-continue").addEventListener("click", () => show("today"));
$("btn-refresh").addEventListener("click", async () => {
  await refresh();
  syncedThisOpen = false; // re-check Google Calendar for deleted bookings too
  renderToday();
});
$("btn-select-all").addEventListener("click", async () => {
  await updateDay((d) => { for (const ev of d.events) d.selected[ev.id] = true; d.confirmed = true; });
  renderToday();
});
$("btn-confirm").addEventListener("click", async () => {
  await updateDay((d) => { d.confirmed = true; });
  params.delete("reason");
  closeOrGo("today");
});

/* ---------- CAPTURE ---------- */

function setCaptureState(state) {
  for (const s of ["form", "working", "result", "empty"]) $(`capture-${s}`).hidden = s !== state;
}

async function currentCaptureEvent() {
  const day = await getDay();
  const id = captureId && !day.status[captureId] ? captureId : day.pending[0];
  return day.events.find((e) => e.id === id) || null;
}

async function renderCapture() {
  const ev = await currentCaptureEvent();
  if (!ev) { setCaptureState("empty"); return; }
  captureId = ev.id;
  const ended = new Date(ev.end).getTime() <= Date.now();
  $("capture-when").textContent = ended ? `Ended at ${fmtTime(ev.end)}` : `${fmtTime(ev.start)} – ${fmtTime(ev.end)}`;
  $("capture-title").textContent = ev.title;
  $("capture-text").value = "";
  setCaptureState("form");
  $("capture-text").focus();
  const settings = await getSettings();
  if (!settings.geminiKey) banner(`Add your Gemini API key in <a href="#" id="go-settings2">Settings</a> first.`);
  $("go-settings2")?.addEventListener("click", (e) => { e.preventDefault(); show("settings"); });
}

async function finishCapture(id, status, extra = {}) {
  const day = await updateDay((d) => {
    d.pending = d.pending.filter((x) => x !== id);
    if (status) d.status[id] = status;
    Object.assign(d, extra.patch ? extra.patch(d) : {});
  });
  await setBadge(day);
  captureId = null;
  return day;
}

async function nextOrClose() {
  const day = await getDay();
  if (day.pending.length) { show("capture"); return; }
  closeOrGo("today");
}

$("btn-schedule").addEventListener("click", schedule);
$("capture-text").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) schedule();
});

function resetStream() {
  $("stream-titles").replaceChildren();
  $("stream-raw").textContent = "";
  delete $("stream-raw").dataset.retry;
  $("stream-count").textContent = "";
  $("stream-box").hidden = true;
}

// Called for every streamed chunk: show the raw JSON as it arrives and the task titles found so far.
function showStream(textSoFar) {
  $("stream-box").hidden = false;
  const pre = $("stream-raw");
  pre.textContent = textSoFar;
  pre.scrollTop = pre.scrollHeight;
  $("stream-count").textContent = `· ${textSoFar.length} chars`;
  const titles = partialTitles(textSoFar);
  const list = $("stream-titles");
  if (titles.length !== list.children.length) {
    list.replaceChildren(...titles.map((t) => Object.assign(document.createElement("li"), { textContent: `📝 ${t}` })));
  }
}

async function schedule() {
  const text = $("capture-text").value.trim();
  if (!text) { $("capture-text").focus(); return; }
  const ev = await currentCaptureEvent();
  if (!ev) return;
  const settings = await getSettings();
  banner("");
  setCaptureState("working");
  try {
    $("working-text").textContent = "Reading your note with Gemini…";
    resetStream();
    const now = new Date();
    const tasks = await parseTasks({
      apiKey: settings.geminiKey, model: settings.geminiModel, text,
      meetingTitle: ev.title, meetingStart: ev.start, meetingEnd: ev.end, now, timeZone: TIMEZONE,
      onText: showStream,
      onRetry: (errors) => {
        $("working-text").textContent = "Answer didn't pass the check — asking Gemini to fix it…";
        $("stream-raw").dataset.retry = errors.join("\n");
      },
    });
    $("stream-box").hidden = true;
    if (!tasks.length) throw new Error("I couldn't find any tasks in that note. Try listing them one per line.");

    $("working-text").textContent = "Finding free time on your calendar…";
    const latest = Math.max(
      now.getTime() + 8 * 24 * 3600e3,
      ...tasks.map((t) => new Date(t.deadline || t.preferredEnd || 0).getTime() + 24 * 3600e3).filter(Number.isFinite)
    );
    const busy = await fetchBusy(now, new Date(latest));
    const planned = scheduleTasks(tasks, busy, now.getTime(), settings.rules);

    $("working-text").textContent = `Booking ${planned.length} task(s)…`;
    const booked = [];
    for (const p of planned) {
      for (const [i, part] of p.parts.entries()) {
        const title = p.parts.length > 1 ? `${p.title} (${i + 1}/${p.parts.length})` : p.title;
        const created = await createTaskEvent({
          title, notes: p.notes, meetingTitle: ev.title,
          start: part.start, end: part.end, reminderMinutes: settings.reminderMinutes,
        });
        booked.push({
          ...created, title, start: part.start, end: part.end, meeting: ev.title, meetingId: ev.id,
          reason: i === 0 ? p.reason : "", bookedAt: Date.now(),
        });
      }
    }
    await addHistory(booked);
    await finishCapture(ev.id, "done");

    $("result-list").replaceChildren(...booked.map(historyItem));
    setCaptureState("result");
  } catch (e) {
    setCaptureState("form");
    banner(e.message, "error");
  }
}

$("btn-nothing").addEventListener("click", async () => {
  const ev = await currentCaptureEvent();
  if (ev) await finishCapture(ev.id, "skipped");
  nextOrClose();
});
$("btn-snooze").addEventListener("click", async () => {
  const ev = await currentCaptureEvent();
  if (ev) {
    await finishCapture(ev.id, null, {
      patch: (d) => ({ snoozed: { ...d.snoozed, [ev.id]: Date.now() + 15 * 60e3 }, prompted: { ...d.prompted, [ev.id]: true } }),
    });
  }
  nextOrClose();
});
$("btn-next").addEventListener("click", nextOrClose);
$("btn-go-today").addEventListener("click", () => show("today"));

/* ---------- SETTINGS ---------- */

async function renderSettings() {
  const s = await getSettings();
  $("s-key").value = s.geminiKey;
  $("s-model").value = s.geminiModel;
  $("s-morning").value = s.morningTime;
  $("s-reminder").value = s.reminderMinutes;
  $("settings-saved").hidden = true;
  $("test-result").textContent = "";
  const signedIn = await isSignedIn();
  $("google-status").textContent = signedIn ? "Connected ✅" : "Not connected";
  $("btn-google-toggle").textContent = signedIn ? "Disconnect" : "Connect";
}

$("btn-google-toggle").addEventListener("click", async () => {
  try {
    if (await isSignedIn()) await signOut();
    else { await signIn(); chrome.runtime.sendMessage({ type: "refresh" }); }
  } catch (e) {
    banner(`Google sign-in failed: ${e.message}`, "error");
  }
  renderSettings();
});

$("btn-test-key").addEventListener("click", async () => {
  $("test-result").textContent = "Testing…";
  try {
    await testKey($("s-key").value.trim(), $("s-model").value.trim() || DEFAULT_SETTINGS.geminiModel);
    $("test-result").textContent = "Works ✅";
  } catch (e) {
    $("test-result").textContent = `Failed: ${e.message}`;
  }
});

$("settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  await saveSettings({
    geminiKey: $("s-key").value.trim(),
    geminiModel: $("s-model").value.trim() || DEFAULT_SETTINGS.geminiModel,
    morningTime: $("s-morning").value || "08:00",
    reminderMinutes: Math.max(0, parseInt($("s-reminder").value, 10) || 0),
  });
  $("settings-saved").hidden = false;
});

/* ---------- RULES ---------- */

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first
const DAY_LETTER = { 0: "S", 1: "M", 2: "T", 3: "W", 4: "T", 5: "F", 6: "S" };
const DAY_NAME = { 0: "Sunday", 1: "Monday", 2: "Tuesday", 3: "Wednesday", 4: "Thursday", 5: "Friday", 6: "Saturday" };
let draftRules = null;

async function renderRules() {
  const s = await getSettings();
  draftRules = structuredClone(s.rules || DEFAULT_RULES);
  $("r-exact").checked = draftRules.honorExactTimes !== false;
  $("r-minpiece").value = draftRules.minPieceMinutes || 30;
  $("r-timefmt").value = s.timeFormat;
  $("r-datefmt").value = s.dateFormat;
  $("rules-saved").hidden = true;
  drawRules();
}

function drawRules() {
  $("rules-list").replaceChildren(
    ...draftRules.windows.map((w, idx) =>
      el("li", { class: w.enabled ? "" : "off" },
        el("div", { class: "rule-head" },
          el("input", {
            type: "checkbox", checked: w.enabled, "aria-label": "Window on",
            onchange: (e) => { w.enabled = e.target.checked; drawRules(); },
          }),
          el("input", {
            type: "text", value: w.label, "aria-label": "Window name",
            oninput: (e) => { w.label = e.target.value; },
          }),
          el("button", {
            type: "button", class: "rule-remove", title: "Remove window",
            onclick: () => { draftRules.windows.splice(idx, 1); drawRules(); },
          }, "×")),
        el("div", { class: "days" },
          DAY_ORDER.map((d) =>
            el("button", {
              type: "button", class: `day${w.days.includes(d) ? " on" : ""}`,
              title: DAY_NAME[d], "aria-pressed": String(w.days.includes(d)),
              onclick: () => {
                w.days = w.days.includes(d) ? w.days.filter((x) => x !== d) : [...w.days, d];
                drawRules();
              },
            }, DAY_LETTER[d]))),
        el("div", { class: "times" },
          el("input", { type: "time", value: w.start, "aria-label": "From", oninput: (e) => { w.start = e.target.value; } }),
          el("span", { class: "muted" }, "to"),
          el("input", { type: "time", value: w.end, "aria-label": "To", oninput: (e) => { w.end = e.target.value; } })))
    )
  );
}

$("btn-add-window").addEventListener("click", () => {
  draftRules.windows.push({
    id: `w${Date.now()}`, label: "New window", days: [1, 2, 3, 4, 5], start: "18:00", end: "19:00", enabled: true,
  });
  drawRules();
});
$("btn-rules-reset").addEventListener("click", () => {
  draftRules = structuredClone(DEFAULT_RULES);
  $("r-exact").checked = true;
  $("r-minpiece").value = DEFAULT_RULES.minPieceMinutes;
  drawRules();
});
$("rules-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  draftRules.honorExactTimes = $("r-exact").checked;
  draftRules.minPieceMinutes = Math.max(15, parseInt($("r-minpiece").value, 10) || 30);
  const saved = await saveSettings({
    rules: draftRules, timeFormat: $("r-timefmt").value, dateFormat: $("r-datefmt").value,
  });
  prefs = saved;
  $("rules-saved").hidden = false;
});

/* ---------- start ---------- */

(async () => {
  prefs = await getSettings();
  const requested = params.get("view");
  if (["today", "capture", "settings", "rules"].includes(requested)) return show(requested);
  // Toolbar popup: jump straight to a waiting follow-up if there is one.
  const day = await getDay();
  show(day.pending.length ? "capture" : "today");
})();
