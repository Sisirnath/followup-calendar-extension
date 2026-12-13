# HANDOFF – read this first (for any AI assistant or developer continuing this project)

## Goal
"FollowUp", a Chrome extension (Manifest V3, plain JS, no build step):
1. **Morning:** lists today's Google Calendar meetings and the user ticks which ones need a follow-up.
   If the user ignores it, the same list pops up again when the first meeting starts.
   The user can tick or untick meetings at any time from the toolbar popup.
2. **When a ticked meeting ends:** a window asks "Any actions to schedule?". The user types free text,
   e.g. "Math HW ch.5, 2 hrs, due Thu, do it tomorrow evening".
3. **Gemini** turns the text into tasks: title, duration, deadline, preferred time.
4. **Scheduler** finds free time and **books the tasks directly** (no approval step) on a separate
   calendar called "FollowUp Tasks". Each booking has an Undo link.
5. **UX should feel like the Trello extension:** a "Connect your Google account" screen, then Google's
   own Allow page, then "Connected ✓".

## Decisions already made (don't change without asking the user)
- **LLM:** Gemini via an API key the user enters in Settings. Default model `gemini-flash-lite-latest` (chosen from the benchmark in RESULTS.md).
  Under consideration: Chrome's built-in Gemini Nano as a no-key option, keeping the API key as a fallback.
- **OAuth scopes are deliberately narrow:** `calendar.events.readonly` + `calendar.app.created`.
  The extension can never edit or delete the user's existing meetings.
- **Sign-in:** `chrome.identity.launchWebAuthFlow` (implicit token flow, silent refresh with `prompt=none`), using a **"Web application"** OAuth client whose redirect URI is `https://<extension-id>.chromiumapp.org/`. This works in Chrome **and Edge**; the user runs Edge, where `getAuthToken` is not supported. The client ID lives in `src/config.js`.
- **No time-of-day restrictions** on booking, and **no approval** before booking.
- Only the **primary** calendar is read.
- **Join:** `src/meetings.js` `extractJoin()` finds the video link (conferenceData → hangoutLink → Meet/Zoom/Teams/Webex URL in the location or description). The Today list shows **Join <provider>**, highlighted from 10 min before the start until the end, and opens it with `chrome.tabs.create`. That needs no extra permission, so it opens a new tab rather than reusing one. Meeting titles link to the event in Google Calendar.
- **Known: frequent sign-outs.** Tokens last 1 h; the silent `prompt=none` renewal fails when Google wants an account choice (several signed-in accounts). The user accepts this for now. Possible fix: pass `login_hint` (the primary calendar's id is the user's email).
- A meeting shows **"Followed up"** only while at least one of its bookings exists (`history[].meetingId`). Undo, or deleting the booking in Google Calendar (checked when the popup opens and on Refresh), resets it to "Follow up". "Waiting for you ›" and "Skipped ›" are clickable and reopen the capture. Unticking a meeting removes it from the queue.
- Gemini receives the meeting's start, end and **length**. "Reschedule this / redo this session" keeps the meeting's own length. A bug booked a 30-min session as 15 min because the prompt had no duration and said "estimate 15–180". Every booking shows its length and has **Edit** (title, date, start, minutes → PATCH on the FollowUp Tasks calendar) next to **Undo**.
- **Work-window rules** (`settings.rules`, Rules tab) limit booking. Defaults come from the user's weekly plan: Mon–Fri 06:00–07:15 and 20:30–21:30, Sat 06:00–07:15, and optional lunch Tue/Thu 12:00–13:00 (off). The lunch time is a guess; the plan didn't give one. Order of attempts: exact time (if asked) → preferred part of day ∩ windows → next window before deadline → split → next window after deadline (flagged) → conflict.
- Defaults are 24h time and "Tue 9 Dec" date format. The user is in Sweden.
- Nothing is sent to any server other than Google (Calendar API and Gemini API).

## File map
| File | Role |
|---|---|
| `manifest.json` | Permissions (there is no `oauth2` block; sign-in uses the web flow) |
| `src/config.js` | Google Web-application client ID (set 2026-12-11; redirect URI https://pifmjdmbflbkeldcnbnkfnjibclhkepc.chromiumapp.org/) and scopes |
| `src/background.js` | 1-minute alarm: morning prompt, first-meeting re-prompt, post-meeting prompt, badge |
| `src/calendar.js` | Calendar REST calls, auth, creates the "FollowUp Tasks" calendar |
| `src/gemini.js` | Prompt and JSON schema for extracting tasks |
| `src/meetings.js` | Join-link extraction (pure, tested) |
| `src/scheduler.js` | Pure free-slot logic (no Chrome APIs) |
| `src/storage.js` | `chrome.storage.local` state (settings, day, history) |
| `app.html` / `app.js` / `app.css` | UI for the popup and the pop-up window: Today, Capture, Settings, Connect |
| `tests/scheduler.test.js` | Run with `npm test` (Node 20+). 36 tests, all passing. |
| `README.md` | User-facing setup guide and privacy table |

## Status (2026-12-11)
- Done: all code written, scheduler tests passing, syntax-checked.
- **Not yet done or verified:** the user hasn't created the Google Cloud OAuth client, and the
  extension has never been loaded and run end-to-end in Chrome.

## Next steps
1. The user creates a **Web application** OAuth client with the redirect URI shown in FollowUp → Settings.
   (An earlier "Chrome Extension" type client exists but isn't used, because Edge doesn't support it.)
2. Put the client ID into `src/config.js` → `GOOGLE_CLIENT_ID`, then reload the extension.
3. Test end to end:
   - Connect your Google account.
   - Today list loads.
   - Click **Follow up now**, enter a note, and check the events are booked in "FollowUp Tasks".
   - Check Undo deletes the booking.
4. Fix whatever breaks. Check the service worker console (chrome://extensions → FollowUp → "service
   worker") and the popup console (right-click the popup → Inspect).
5. Optional: Gemini Nano (no key), reading more calendars than just primary.

## Debug tips
- Reset today's state from the service worker console: `chrome.storage.local.remove('day')`
- Error `redirect_uri_mismatch`: the redirect URI in Cloud Console must exactly equal
  `chrome.identity.getRedirectURL()`, including the trailing slash.
- Error `access_denied` / "access blocked": the user isn't added as a **Test user** on the consent screen.
- Error `403 insufficient scopes`: the scopes weren't added under **Data access**, or the user unticked
  a permission. Disconnect and connect again.


## Session 2 additions (Dec 2026)
- `src/llm.js`: streaming clients for Gemini (SSE, `streamGenerateContent?alt=sse`) and Ollama (NDJSON, `/api/chat`). Each takes `onText(fullTextSoFar)`.
- `src/validate.js`: `validateReply`, a strict schema check that returns readable errors, and `partialTitles` for the live UI.
- `src/gemini.js`: `extractTasks` streams, validates, and retries once with the errors (as a model turn plus a correction turn), then returns `{tasks, metrics}`. `parseTasks` is a thin wrapper for the extension.
- Capture screen: `#stream-titles` and `#stream-box` show the live reply (`showStream` in app.js).
- `bench/`: `cases.json` (15 cases, fixed now 2026-12-08 10:00 Stockholm), `grade.js`, `prices.json` (check the prices on Google's site), and `run.js`, which reads `.env` and writes RESULTS.md and bench/results.json.
- Secrets: `.env` is git-ignored and `.env.example` is the template.
- Days without a time: the prompt lists the next 14 dates, and a named day becomes a whole-day window that the scheduler narrows to the work windows. All task fields are required, in a fixed order, and a preferred window needs both ends.
- "Morning" is 05:00–12:00 in the prompt, so the work windows in the Rules tab decide the actual time. It was 08:00–12:00, which missed the 06:00–07:15 windows.
- Known gap: "for Friday's workshop" is not always read as a deadline. The Help tab tells users to write "by Friday".
- Icon source: `icons/icon.svg` (32, 48, 128 px) and `icons/icon-small.svg` (16 px).
- RESULTS.md was rerun with this prompt: 15/15 on both models. A rerun overwrites its hand-written "What changed" section. Flash's free tier allows 20 requests a day.
