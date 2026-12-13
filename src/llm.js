// Streaming chat clients. Works the same in the extension (browser fetch) and in Node 18+.
// Each call streams text through onText(fullTextSoFar) and resolves with the final text,
// token usage and timings.
//
//   provider = { kind: "gemini", apiKey, model }               (Google AI Studio key)
//            | { kind: "ollama", model, host?: "http://localhost:11434" }
//   messages = [{ role: "user" | "model", text }]

const GEMINI = "https://generativelanguage.googleapis.com/v1beta/models";

/** Read a fetch body line by line (SSE and NDJSON are both line-based). */
async function* lines(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
      if (line) yield line;
    }
  }
  if (buf.trim()) yield buf.trim();
}

/** Gemini's schema dialect (OBJECT / nullable) -> standard JSON Schema for Ollama. */
export function toJsonSchema(s) {
  const out = {};
  const type = s.type?.toLowerCase();
  if (type) out.type = s.nullable ? [type, "null"] : type;
  if (s.description) out.description = s.description;
  if (s.properties) {
    out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toJsonSchema(v)]));
    out.additionalProperties = false;
  }
  if (s.required) out.required = s.required;
  if (s.items) out.items = toJsonSchema(s.items);
  return out;
}

async function errorText(res) {
  const body = await res.text().catch(() => "");
  try { return JSON.parse(body)?.error?.message || JSON.parse(body)?.error || body; } catch { return body || `HTTP ${res.status}`; }
}

async function streamGemini({ apiKey, model }, messages, schema, onText) {
  if (!apiKey) throw new Error("Add your Gemini API key in Settings first.");
  const t0 = Date.now();
  const res = await fetch(`${GEMINI}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      contents: messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
      generationConfig: { responseMimeType: "application/json", responseSchema: schema, temperature: 0.1 },
    }),
  });
  if (!res.ok) throw Object.assign(new Error(`Gemini: ${await errorText(res)}`), { status: res.status });
  let text = "", ttftMs = null, usage = {}, modelVersion = model;
  for await (const line of lines(res)) {
    if (!line.startsWith("data:")) continue;
    const chunk = JSON.parse(line.slice(5));
    const piece = chunk.candidates?.[0]?.content?.parts?.map((p) => (p.thought ? "" : p.text || "")).join("") || "";
    if (piece) {
      ttftMs ??= Date.now() - t0;
      text += piece;
      onText?.(text);
    }
    if (chunk.usageMetadata) usage = chunk.usageMetadata;
    if (chunk.modelVersion) modelVersion = chunk.modelVersion;
  }
  return {
    text, ttftMs, latencyMs: Date.now() - t0, modelVersion,
    inputTokens: usage.promptTokenCount || 0,
    // Thinking tokens are billed as output.
    outputTokens: (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0),
  };
}

async function streamOllama({ model, host = "http://localhost:11434" }, messages, schema, onText) {
  const t0 = Date.now();
  const res = await fetch(`${host}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model, stream: true, format: toJsonSchema(schema), options: { temperature: 0.1 },
      messages: messages.map((m) => ({ role: m.role === "model" ? "assistant" : "user", content: m.text })),
    }),
  }).catch((e) => { throw new Error(`Ollama not reachable at ${host} (${e.message}). Is "ollama serve" running?`); });
  if (!res.ok) throw Object.assign(new Error(`Ollama: ${await errorText(res)}`), { status: res.status });
  let text = "", ttftMs = null, last = {};
  for await (const line of lines(res)) {
    const chunk = JSON.parse(line);
    const piece = chunk.message?.content || "";
    if (piece) {
      ttftMs ??= Date.now() - t0;
      text += piece;
      onText?.(text);
    }
    if (chunk.done) last = chunk;
  }
  return {
    text, ttftMs, latencyMs: Date.now() - t0, modelVersion: model,
    inputTokens: last.prompt_eval_count || 0, outputTokens: last.eval_count || 0,
  };
}

export function streamChat(provider, messages, schema, onText) {
  if (provider.kind === "ollama") return streamOllama(provider, messages, schema, onText);
  return streamGemini(provider, messages, schema, onText);
}
