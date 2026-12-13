# FollowUp — model benchmark

> **Note:** these results are from before the prompt was changed to handle a day named without a time ("tomorrow", "mañana"). Both models need a fresh `npm run bench` with the new prompt. Do not use `--fill` on this table, because it would mix the two prompts.

Run on 2026-12-13 06:12 UTC with `npm run bench`. 15 baseline notes from [bench/cases.json](bench/cases.json); the "current time" is fixed at 2026-12-08T10:00:00+01:00 (Europe/Stockholm) so results are repeatable.

| Model | Success | Valid JSON (1st try) | Schema-valid (1st try) | Valid after 1 retry | Median latency | Median time to first token | Tokens in / out | Cost of answered runs (paid tier) |
|---|---|---|---|---|---|---|---|---|
| `gemini:gemini-flash-latest`<br><sub>gemini-3.8-flash</sub> | **10/15** (67%) | 100% | 79% | 86% | 23561 ms | 21967 ms | 10692 / 52323 | $0.2042 |
| `gemini:gemini-flash-lite-latest`<br><sub>gemini-3.5-flash-lite</sub> | **14/15** (93%) | 100% | 100% | 100% | 1063 ms | 914 ms | 8825 / 1882 | $0.00735 |

**How to read it**
- **Success** — the final answer passed validation *and* matched the expected tasks (count, minutes, dates, exact times).
- **Valid JSON** — the first reply parsed as JSON. **Schema-valid** — it also passed [src/validate.js](src/validate.js). If not, the app retries once, sending the validation errors back to the model.
- **No reply** — `gemini:gemini-flash-latest`: 1. The service never answered these, so they count as not successful but are left out of the JSON percentages.
- **Overloads** — cases where the service returned an overload or quota error were run again. Cases the model answered, right or wrong, were kept as they were.
- **Latency** — whole call, including the retry when there was one. **Time to first token** — when streaming text first appeared.
- **Cost** — token counts × prices in [bench/prices.json](bench/prices.json). On the free tier the actual cost was $0.

## Per case

| Case | `gemini:gemini-flash-latest` | `gemini:gemini-flash-lite-latest` |
|---|---|---|
| hw-deadline | ✅ | ✅ |
| reschedule-30min | ❌ 🔁 The AI's answer still didn't pass validation after one retry: tasks[0].preferredStart must be null or an ISO 8601 date-time with UTC offset (e.g. 2026-12-08T19:00:00+01:00), got "2026-12-09T08:00:00+0 | ✅ |
| exact-call | ✅ | ✅ |
| three-items | ✅ | ✅ |
| chit-chat-plus-one | ✅ | ✅ |
| split-sessions | ✅ | ✅ |
| tonight-window | ❌ 🔁 The AI's answer still didn't pass validation after one retry: tasks[0].preferredStart must be null or an ISO 8601 date-time with UTC offset (e.g. 2026-12-08T19:00:00+01:00), got "2026-12-08T18:00:00+0 | ✅ |
| two-errands | ✅ | ✅ |
| rewatch-90min | ❌ "Watch Neural networks lecture recording": start none, expected on 2026-12-12 | ✅ |
| no-tasks | ❌ Gemini: You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. To monitor your current  | ✅ |
| big-assignment | ✅ 🔁 | ✅ |
| quick-task | ✅ | ✅ |
| exact-gym | ✅ | ✅ |
| messy-four | ✅ | ✅ |
| non-english | ❌ "Revisar el informe de ventas": start none, expected on 2026-12-09 | ❌ "Revisar el informe de ventas – Ventas semanal": start none, expected on 2026-12-09 |

🔁 = first reply failed validation and was retried once.
