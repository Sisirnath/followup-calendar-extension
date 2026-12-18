# FollowUp – After-Meeting Action Scheduler (Chrome extension)

When a meeting or class ends, FollowUp asks what you need to do next. It reads your note with Gemini and books the time on your Google Calendar.

> Built for the School of AI course (EAG V4): Session 1 is the extension, Session 2 adds streaming, validated JSON and a model benchmark ([RESULTS.md](RESULTS.md)).

**▶ [Watch the 90-second demo on YouTube](https://www.youtube.com/watch?v=HfttP0atW84).** It shows the real interface with sample meetings and a simulated calendar.

**Get the code:** `git clone` this repo, or click **Code → Download ZIP** and unzip it. Then follow [Setup](#setup-about-10-minutes-one-time) below.

| Folder / file | What it is |
|---|---|
| `manifest.json`, `app.html`, `app.js`, `app.css`, `icons/` | The extension (Manifest V3, plain JS, no build step) |
| `src/` | Calendar, Gemini, streaming, validation, scheduler and storage modules |
| `bench/` | Baseline task set, grader and benchmark runner (`npm run bench`) |
| `tests/` | Unit tests (`npm test`) |
| `.env.example` | Template for your API key. Copy it to `.env`, which is never committed |

## Screenshots

| 1. Write what you need to do | 2. Gemini's reply streams in | 3. Tasks are booked |
|---|---|---|
| ![Note screen after a meeting called Math 101, with three tasks typed in](docs/screenshots/1-note.png) | ![Two task titles and the raw JSON appearing while the reply arrives](docs/screenshots/2-streaming.png) | ![Three booked tasks with their times and Edit and Undo links](docs/screenshots/3-booked.png) |

| Today's meetings | Work windows in Rules | Help |
|---|---|---|
| ![List of today's meetings with Join buttons and recently booked tasks](docs/screenshots/4-today.png) | ![Morning, evening and Saturday work windows with days and times](docs/screenshots/5-rules.png) | ![Do's and don'ts for writing a note](docs/screenshots/6-help.png) |

*The meetings are sample data. The AI reply is a real one from Gemini Flash-Lite, replayed for the screenshots.*

## How it works

1. **Morning check-in.** At your morning time (8:00 by default), or the first time Chrome opens after it, a small window lists today's meetings. Tick the ones that need a follow-up.
2. **If you ignore it,** the same window comes back when your first meeting starts.
3. **Join from the extension.** Meetings with a Google Meet, Zoom, Teams or Webex link get a **Join** button, highlighted from 10 minutes before the start. Click a title to open the event in Google Calendar.
4. **Change it at any time.** Click the toolbar icon to tick or untick a meeting, or use **Follow up now** to capture tasks straight away.
5. **After each ticked meeting ends,** a window asks *"Any actions to schedule?"*. Write it naturally, for example:
   > Math HW chapter 5, about 2 hours, due Thursday, do it tomorrow evening. Read lab handout, 30 min, before Friday.
6. Gemini splits the note into tasks, each with a duration, a deadline and a preferred time. FollowUp then books the tasks right away on a separate calendar called **"FollowUp Tasks"**. Every booking has an **Undo** link.
7. **Rules tab.** Tasks are only booked inside your **work windows**, which are pre-filled as Mon–Fri 06:00–07:15 and 20:30–21:30, Sat 06:00–07:15, and an optional Tue/Thu lunch that is off by default. A free calendar alone is never enough.
   - An exact time you ask for ("at 19:00 tomorrow") is still honoured. You can switch this off.
   - A task too long for one window is split into sessions, for example "(1/2)" and "(2/2)".
   - If nothing fits before the deadline, the task is booked in the next window after it and flagged ⚠.
   - Time format (24h/12h) and date format are also set here.

## Writing notes: do's and don'ts (version 1.1.0)

The same guide is in the extension's **Help** tab.

| Do write | What happens |
|---|---|
| "by Friday" | It's due then, and is booked in a free work window before the end of Friday |
| "on Friday" | It's booked on that day |
| "tomorrow morning" | It's booked in your morning work window, which you set in the **Rules** tab |
| "at 19:00 tomorrow" | It's booked at that exact time if it's free |
| "30 min" | That length is used. Without one, the AI guesses |

| Avoid | Why |
|---|---|
| "for Friday's workshop" | The due date can be missed. Write "by Friday" instead |
| "every Monday" | Repeating tasks aren't supported |
| "move this meeting" | FollowUp can't change your meetings. It books a new task and leaves the meeting where it is |
| Private details | Your note goes to Google Gemini, which may use it to improve its products on a free key |

Tasks are booked straight away, so check the result and use **Edit** or **Undo** if something is off.

## Setup (about 10 minutes, one time)

### 1. Load the extension
1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and pick this folder (`EAG_V4_Wk1`).
3. Copy the **ID** shown on the FollowUp card (32 letters, e.g. `abcdefghijklmnopabcdefghijklmnop`).

### 2. Create a Google OAuth client (in your own Google Cloud project)
1. Go to <https://console.cloud.google.com/>, create a project (e.g. "FollowUp").
2. **APIs & Services → Library →** enable **Google Calendar API**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform):
   - User type **External**, app name "FollowUp", your email as support/developer contact.
   - **Audience / Test users →** add your own Google account.
   - **Data access / Scopes →** add
     `.../auth/calendar.events.readonly` and `.../auth/calendar.app.created`.
4. **Clients → Create client →** application type **Web application**, name `FollowUp`.
   Under **Authorized redirect URIs** add `https://<extension-id>.chromiumapp.org/`, using the ID from step 1.3.
   The exact URL is also shown on FollowUp's Connect screen and in Settings, with a **Copy** button.
5. Copy the generated **Client ID** (`…apps.googleusercontent.com`).

This sign-in method (`launchWebAuthFlow`, the same one the Trello extension uses) works in **Chrome and Microsoft Edge**.

### 3. Plug it in
1. Open `src/config.js` and replace `PASTE_WEB_CLIENT_ID.apps.googleusercontent.com` with your client ID.
2. Go back to `chrome://extensions` (or `edge://extensions`) and click the **reload ↻** icon on FollowUp.
   (The ID stays the same as long as you load it from the same folder.)

### 4. Gemini key
1. Get a key at <https://aistudio.google.com/apikey>.
2. Click the FollowUp icon, open **Settings**, paste the key, then click **Test key** and **Save**.
   The default model is `gemini-flash-lite-latest`, which was as accurate as `gemini-flash-latest` in our [benchmark](RESULTS.md), but much faster and cheaper. You can change it to any model your key can use.

### 5. Connect your calendar
Open **Today** and click **Connect Google Calendar**. Google will warn *"Google hasn't verified this app"*. That's expected, because it's your own app in testing mode. Click **Continue** and allow access.

## Demo tips
- To skip waiting for a meeting to end, click **Follow up now** next to any meeting in the Today list.
- To see the morning prompt again: open the extension's service worker console from `chrome://extensions` and run `chrome.storage.local.remove('day')`. Then set the morning time in Settings to a minute or two from now.

## Privacy: what access you're giving, and to whom

| What | Who gets it | What it allows |
|---|---|---|
| `calendar.events.readonly` | **Your own** Google Cloud OAuth client, used only by this extension in your Chrome | Read events on your calendars: titles, times, attendees, descriptions. It cannot change anything. FollowUp only uses titles and times. |
| `calendar.app.created` | Same | Create **one** secondary calendar ("FollowUp Tasks") and add, edit or delete events **in that calendar only**. It cannot touch your existing meetings. |
| Your note + meeting title + current time and time zone | **Google Gemini API**, under your API key | Turned into structured tasks. On the **free tier, Google may use prompts to improve its products and human reviewers may read them**, so don't write anything sensitive. On a paid (billing-enabled) key this doesn't happen. |
| Gemini key, today's meeting list, booking history | Stored only in `chrome.storage.local` in this Chrome profile | Stored in plain text on your disk, inside your Chrome profile. |

Nothing goes to any other server. There's no analytics, and the developer (you) and Anthropic receive nothing.

**To revoke everything:** in Settings click **Disconnect**, which also revokes the token at Google. You can also remove "FollowUp" at <https://myaccount.google.com/permissions>, delete the key in AI Studio, and remove the extension.

## Files
- `manifest.json`: permissions and OAuth scopes
- `src/background.js`: one-minute timer that decides when to pop up
- `src/calendar.js`: Google Calendar API calls
- `src/gemini.js`: prompt and JSON schema for task extraction
- `src/scheduler.js`: free-slot finder (pure JS, unit-tested in `tests/`)
- `app.html / app.js / app.css`: popup and window UI (Today, Follow-up and Settings views)

## Limitations
- It only reads your **primary** calendar. Meetings on other calendars (for example a subscribed school calendar) don't show up yet.
- It only works while Chrome is running.
- In testing mode Google may ask you to sign in again about once a week.

## Session 2: streaming, validated JSON, benchmark

- **Streaming.** The reply streams from Gemini's `streamGenerateContent` endpoint. While it arrives, the capture screen shows the raw JSON and each task title as soon as it appears. The code is in [src/llm.js](src/llm.js), which also supports local Ollama models.
- **Schema and validation.** Gemini is given a response schema, and every reply is then checked by [src/validate.js](src/validate.js): types, 5–720 minutes, ISO dates with an offset, end after start, and no unknown fields. If the check fails, the extension retries once, sending the error list back to the model. If the answer still fails, nothing is booked. See `extractTasks` in [src/gemini.js](src/gemini.js).
- **Benchmark.** [bench/cases.json](bench/cases.json) holds 15 baseline notes with their expected answers. `npm run bench` runs them on two models and writes [RESULTS.md](RESULTS.md), which records success, valid-JSON rate, latency, time to first token, tokens and cost.

### API keys: never in the code
- **Extension:** you paste the Gemini key into **Settings**. It's stored only in your browser (`chrome.storage.local`).
- **Benchmark:** the key lives in a `.env` file, which `.gitignore` keeps out of git. Only the empty template `.env.example` is shared.

```bash
cp .env.example .env      # then open .env and paste your key after GEMINI_API_KEY=
npm run bench
```

To compare against a local model instead, install [Ollama](https://ollama.com), run `ollama pull llama3.2`, and set `BENCH_MODELS=gemini:gemini-flash-latest,ollama:llama3.2` in `.env`.
