# FollowUp — model benchmark

Run on 2026-12-13 08:13 UTC with `npm run bench`. 15 baseline notes from [bench/cases.json](bench/cases.json); the "current time" is fixed at 2026-12-08T10:00:00+01:00 (Europe/Stockholm) so results are repeatable.

| Model | Success | Valid JSON (1st try) | Schema-valid (1st try) | Valid after 1 retry | Median latency | Median time to first token | Tokens in / out | Cost of answered runs (paid tier) |
|---|---|---|---|---|---|---|---|---|
| `gemini:gemini-flash-latest`<br><sub>gemini-3.8-flash</sub> | **15/15** (100%) | 100% | 100% | 100% | 35254 ms | 34709 ms | 14510 / 17717 | $0.0773 |
| `gemini:gemini-flash-lite-latest`<br><sub>gemini-3.5-flash-lite</sub> | **15/15** (100%) | 100% | 100% | 100% | 738 ms | 579 ms | 14510 / 1955 | $0.00924 |

**How to read it**
- **Success** — the final answer passed validation *and* matched the expected tasks (count, minutes, dates, exact times).
- **Valid JSON** — the first reply parsed as JSON. **Schema-valid** — it also passed [src/validate.js](src/validate.js). If not, the app retries once, sending the validation errors back to the model.
- **Latency** — whole call, including the retry when there was one. **Time to first token** — when streaming text first appeared.
- **Cost** — token counts × prices in [bench/prices.json](bench/prices.json). On the free tier the actual cost was $0.

## What changed since the first run

| Run | Flash | Flash-Lite |
|---|---|---|
| First run, original prompt | 10/15 (one note never answered, quota ran out) | 14/15 |
| This run, improved prompt | 15/15 | 15/15 |

The first run showed broken dates, dropped days ("Saturday", "mañana") and missing window ends. The fix gave the model a calendar of real dates, required every field in a fixed order, and required both ends of a time window. The prompt was improved using these same 15 notes, so 15/15 does not mean the models are always right. New kinds of notes can still fail. Each model was run once on each note.

## Per case

| Case | `gemini:gemini-flash-latest` | `gemini:gemini-flash-lite-latest` |
|---|---|---|
| hw-deadline | ✅ | ✅ |
| reschedule-30min | ✅ | ✅ |
| exact-call | ✅ | ✅ |
| three-items | ✅ | ✅ |
| chit-chat-plus-one | ✅ | ✅ |
| split-sessions | ✅ | ✅ |
| tonight-window | ✅ | ✅ |
| two-errands | ✅ | ✅ |
| rewatch-90min | ✅ | ✅ |
| no-tasks | ✅ | ✅ |
| big-assignment | ✅ | ✅ |
| quick-task | ✅ | ✅ |
| exact-gym | ✅ | ✅ |
| messy-four | ✅ | ✅ |
| non-english | ✅ | ✅ |

🔁 = first reply failed validation and was retried once.
