# FollowUp: an AI after-meeting action scheduler (Chrome/Edge extension)

## The problem
Right after a class or meeting I usually know what I need to do next: homework, a recording to re-watch, a report to review. By evening I've forgotten, or never blocked time for it. Calendar apps remind me *before* meetings, but nothing asks me what to do *after* one.

## What I built
FollowUp is a browser extension (Manifest V3, works in Chrome and Microsoft Edge) that closes this loop with Google Calendar and Gemini:

1. **Morning check-in.** It lists today's meetings and I tick the ones that need a follow-up. If I ignore it, it asks again when my first meeting starts. I can change the ticks at any time from the toolbar.
2. **After a ticked meeting ends,** a window asks *"Any actions to schedule?"* I type naturally, for example: *"Write 10 sentences, 30 min, due Thursday. Watch episode 2, tomorrow evening."*
3. **Gemini** turns the note into structured tasks: title, duration, deadline, preferred time, and whether I gave an exact time. It returns JSON that has to match a fixed format.
4. **A scheduler I wrote** finds free time on my calendar, but only inside my own **work windows**. These come pre-filled from my weekly plan (Mon–Fri 06:00–07:15 and 20:30–21:30, Sat 06:00–07:15). It splits long tasks across windows and flags anything that can't be finished before its deadline.
5. It **books the tasks straight away** on a separate "FollowUp Tasks" calendar. Every booking shows its length and has **Edit** and **Undo**.

## Design choices
- **Least privilege:** read-only access to my events, plus write access *only* to the calendar the extension creates. It can't change or delete my existing meetings.
- **No backend server:** everything runs in the browser. Data goes only to Google (Calendar and Gemini APIs).
- **Model output is not trusted blindly:** the scheduling is deterministic code with unit tests. The LLM only interprets language.

## Problems I hit and how I solved them
- **Edge doesn't support Chrome's built-in sign-in API.** I switched to `chrome.identity.launchWebAuthFlow`, the same pattern the Trello extension uses, with a Web-application OAuth client.
- **"Free" doesn't mean "available":** the first version booked homework at 22:45. I added a Rules tab with work windows and time/date formats.
- **Duration bug:** "Reschedule this session" was booked as 15 minutes instead of 30. The cause was that the prompt never told Gemini how long the meeting was, and suggested a minimum estimate. I fixed it by sending the meeting's length and adding a priority rule for durations.
- **Status getting out of sync:** undoing a booking, or deleting it in Google Calendar, now resets the meeting to "Follow up".

## Tech
JavaScript (ES modules, no build step), Chrome Extensions API (alarms, notifications, identity, storage), Google Calendar REST API, Gemini API with structured JSON output, and Node's built-in test runner (18 tests). Built iteratively with Claude Code as a pair-programming assistant.

## What's next
Support for more than the primary calendar, travel-week rules, and an on-device model (Gemini Nano) so no API key is needed.
