#!/usr/bin/env node
// Runs the baseline task set (bench/cases.json) on two or more models and writes RESULTS.md.
//
//   1. cp .env.example .env      and put your Gemini key in .env (never commit it)
//   2. npm run bench             (or: npm run bench -- --only=exact-call,no-tasks)
//   3. npm run bench -- --fill   re-runs ONLY cases where the service never answered (overload, quota).
//                                Cases the model answered, right or wrong, are never re-run.
//
// The API key is read from .env only — it is never in the code and never printed.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// --- tiny .env loader (no dependency) --------------------------------------------------------
function loadEnv(file) {
  if (!existsSync(file)) return false;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return true;
}
loadEnv(join(ROOT, ".env"));

const set = JSON.parse(readFileSync(join(ROOT, "bench/cases.json"), "utf8"));
process.env.TZ = set.timeZone; // grade dates in the case set's zone, whatever the machine's zone is

const { extractTasks } = await import("../src/gemini.js");
const { grade } = await import("./grade.js");
const prices = JSON.parse(readFileSync(join(ROOT, "bench/prices.json"), "utf8"));

const models = (process.env.BENCH_MODELS || "gemini:gemini-flash-latest,gemini:gemini-flash-lite-latest")
  .split(",").map((s) => s.trim()).filter(Boolean)
  .map((s) => { const [kind, ...rest] = s.split(":"); return { kind, model: rest.join(":") }; });
const delay = Number(process.env.BENCH_DELAY_MS ?? 4000);
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",");
const cases = set.cases.filter((c) => !only || only.includes(c.id));
const fill = process.argv.includes("--fill");
const previous = fill ? JSON.parse(readFileSync(join(ROOT, "bench/results.json"), "utf8")) : [];
const noReply = (r) => !!r.error && !r.metrics;

if (models.some((m) => m.kind === "gemini") && !process.env.GEMINI_API_KEY) {
  console.error("Missing GEMINI_API_KEY. Copy .env.example to .env and paste your key there (the file is git-ignored).");
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = new Date(set.now);
const at = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); const d = new Date(now); d.setHours(h, m, 0, 0); return d.toISOString(); };

function providerFor(m) {
  return m.kind === "ollama"
    ? { kind: "ollama", model: m.model, host: process.env.OLLAMA_HOST || "http://localhost:11434" }
    : { kind: "gemini", model: m.model, apiKey: process.env.GEMINI_API_KEY };
}

async function runCase(m, c) {
  const [title, s, e] = c.meeting;
  const args = { provider: providerFor(m), text: c.note, meetingTitle: title, meetingStart: at(s), meetingEnd: at(e), now, timeZone: set.timeZone };
  for (let tryNo = 0; ; tryNo++) {
    try {
      const { tasks, metrics } = await extractTasks(args);
      return { tasks, metrics, ...grade(tasks, c.expect) };
    } catch (err) {
      // Service trouble, not a model answer: wait and ask again.
      const busy = [429, 500, 502, 503, 504].includes(err.status);
      if (busy && tryNo < 5) { process.stdout.write(` (HTTP ${err.status}, waiting 30 s)`); await sleep(30000); continue; }
      return { tasks: [], metrics: err.metrics || null, pass: false, fails: [err.message.slice(0, 200)], error: true };
    }
  }
}

const median = (xs) => { const a = xs.filter((x) => x != null).sort((p, q) => p - q); return a.length ? a[Math.floor((a.length - 1) / 2)] : null; };
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : "–");
const money = (x) => (x === 0 ? "$0" : x < 0.01 ? `$${x.toFixed(5)}` : `$${x.toFixed(4)}`);

const all = [];
for (const m of models) {
  const label = `${m.kind}:${m.model}`;
  console.log(`\n▶ ${label}`);
  const rows = [];
  for (const c of cases) {
    const kept = previous.find((p) => p.label === label)?.rows.find((r) => r.id === c.id);
    if (kept && !noReply(kept)) { rows.push(kept); continue; }
    process.stdout.write(`  ${c.id.padEnd(20)}`);
    const r = await runCase(m, c);
    rows.push({ id: c.id, ...r });
    const mt = r.metrics;
    console.log(` ${r.pass ? "✅" : "❌"}${mt ? `  ${mt.latencyMs} ms${mt.attempts > 1 ? "  (retried)" : ""}` : ""}${r.pass ? "" : `  ${r.fails.join("; ")}`}`);
    if (delay) await sleep(delay);
  }
  const price = m.kind === "ollama" ? { input: 0, output: 0 } : prices[m.model];
  const withMetrics = rows.filter((r) => r.metrics);
  const inTok = withMetrics.reduce((a, r) => a + r.metrics.inputTokens, 0);
  const outTok = withMetrics.reduce((a, r) => a + r.metrics.outputTokens, 0);
  const cost = price ? (inTok * price.input + outTok * price.output) / 1e6 : null;
  all.push({
    label, model: m, rows,
    modelVersion: withMetrics.at(-1)?.metrics.modelVersion || m.model,
    success: rows.filter((r) => r.pass).length,
    firstJson: withMetrics.filter((r) => r.metrics.firstPassJsonValid).length,
    firstValid: withMetrics.filter((r) => r.metrics.firstPassValid).length,
    finalValid: withMetrics.filter((r) => r.metrics.finalValid).length,
    retries: withMetrics.filter((r) => r.metrics.attempts > 1).length,
    errors: rows.filter(noReply).length,
    answered: withMetrics.length,
    medLatency: median(withMetrics.map((r) => r.metrics.latencyMs)),
    medTtft: median(withMetrics.map((r) => r.metrics.ttftMs)),
    inTok, outTok, cost, priced: !!price,
  });
}

// --- write RESULTS.md --------------------------------------------------------------------------
const n = cases.length;
let md = `# FollowUp — model benchmark\n\n`;
md += `Run on ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC with \`npm run bench\`. `;
md += `${n} baseline notes from [bench/cases.json](bench/cases.json); the "current time" is fixed at ${set.now} (${set.timeZone}) so results are repeatable.\n\n`;
md += `| Model | Success | Valid JSON (1st try) | Schema-valid (1st try) | Valid after 1 retry | Median latency | Median time to first token | Tokens in / out | Cost of answered runs (paid tier) |\n`;
md += `|---|---|---|---|---|---|---|---|---|\n`;
for (const r of all) {
  md += `| \`${r.label}\`${r.modelVersion !== r.model.model ? `<br><sub>${r.modelVersion}</sub>` : ""} | **${r.success}/${n}** (${pct(r.success, n)}) | ${pct(r.firstJson, r.answered)} | ${pct(r.firstValid, r.answered)} | ${pct(r.finalValid, r.answered)} | ${r.medLatency ?? "–"} ms | ${r.medTtft ?? "–"} ms | ${r.inTok} / ${r.outTok} | ${r.priced ? money(r.cost) : "price not set"} |\n`;
}
md += `\n**How to read it**\n`;
md += `- **Success** — the final answer passed validation *and* matched the expected tasks (count, minutes, dates, exact times).\n`;
md += `- **Valid JSON** — the first reply parsed as JSON. **Schema-valid** — it also passed [src/validate.js](src/validate.js). If not, the app retries once, sending the validation errors back to the model.\n`;
const missing = all.filter((r) => r.errors);
if (missing.length) md += `- **No reply** — ${missing.map((r) => `\`${r.label}\`: ${r.errors}`).join(", ")}. The service never answered these, so they count as not successful but are left out of the JSON percentages.\n`;
if (fill) md += `- **Overloads** — cases where the service returned an overload or quota error were run again. Cases the model answered, right or wrong, were kept as they were.\n`;
md += `- **Latency** — whole call, including the retry when there was one. **Time to first token** — when streaming text first appeared.\n`;
md += `- **Cost** — token counts × prices in [bench/prices.json](bench/prices.json). On the free tier the actual cost was $0.\n\n`;
md += `## Per case\n\n| Case | ${all.map((r) => `\`${r.label}\``).join(" | ")} |\n|---|${all.map(() => "---").join("|")}|\n`;
for (const c of cases) {
  md += `| ${c.id} | ${all.map((r) => {
    const row = r.rows.find((x) => x.id === c.id);
    const tag = row.pass ? "✅" : "❌";
    const retried = row.metrics?.attempts > 1 ? " 🔁" : "";
    return `${tag}${retried}${row.pass ? "" : ` ${row.fails.join("; ").replace(/\|/g, "\\|")}`}`;
  }).join(" | ")} |\n`;
}
md += `\n🔁 = first reply failed validation and was retried once.\n`;

writeFileSync(join(ROOT, "RESULTS.md"), md);
writeFileSync(join(ROOT, "bench/results.json"), JSON.stringify(all.map(({ model, ...r }) => r), null, 2));
console.log(`\nWrote RESULTS.md and bench/results.json`);
