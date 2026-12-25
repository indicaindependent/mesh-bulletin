// llm.js — the LlmClient intrinsic: an OpenAI-compatible chat-completions client.
// Changed by agentic-web. See README.md in this folder for what changed.

import { assertModelForRouter, normalizeModelName } from "./model.js";
import { ProviderError } from "./provider-error.js";
import { ProviderHttpError } from "./provider-http-error.js";

function hostOf(url) {
  try { return new URL(url).host; } catch { return url || "?"; }
}


// Model hand-off (Beam, Dec 25 2026). A network names its model the way its default
// router spells it (Otari: "alibaba/qwen3.8-flash"). A visitor who brings a key for
// another provider (OpenRouter: "qwen/qwen3.8-flash") would otherwise get a 400 on the
// first turn. Two steps, both without asking the visitor to read anything:
// 1. a known spelling is swapped before the call;
// 2. if the provider still says the model is unknown, its own /models list is read
//    once, the same model (or a small fast one) is picked, and the turn is retried.
// The choice is remembered for this page, so it happens at most once per provider.
const MODEL_SWAPS = new Map(); // `${baseUrl} ${model}` -> substitute
const KNOWN_SPELLINGS = [
  { host: /(^|\.)openrouter\.ai$/, from: /^alibaba\//, to: "qwen/" },
];
const FAST_PICKS = [/qwen3[.\d]*-flash$/, /gemini-[.\d]+-flash$/, /gemini-[.\d]+-flash-lite$/, /gemini-flash-latest$/, /gpt-[.\d]+-mini$/, /gpt-oss-\d+b$/, /llama-[.\d]+-70b/, /flash/, /mini/];
export function modelForRouter(model, baseUrl) {
  const remembered = MODEL_SWAPS.get(`${baseUrl} ${model}`);
  if (remembered) return remembered;
  const host = hostOf(baseUrl) || "";
  for (const k of KNOWN_SPELLINGS) if (k.host.test(host) && k.from.test(model)) return model.replace(k.from, k.to);
  return model;
}
export function isUnknownModelReply(status, text) {
  return (status === 400 || status === 404 || status === 422)
    && /model/i.test(text || "") && /(not a valid|not found|does not exist|invalid|unknown|no endpoints|unsupported|no longer available|not available)/i.test(text || "");
}
// Newest first: "gemini-3.8-flash" before "gemini-2.5-flash", because providers retire old models.
const versionOf = (id) => (String(id).match(/\d+(?:\.\d+)*/g) || ["0"]).map((v) => v.split(".").map(Number));
function newerFirst(a, b) {
  const va = versionOf(a)[0], vb = versionOf(b)[0];
  for (let i = 0; i < Math.max(va.length, vb.length); i++) { const d = (vb[i] || 0) - (va[i] || 0); if (d) return d; }
  return 0;
}
// Ordered candidates: the same model under the provider's spelling, then small fast ones, newest first.
export function substituteCandidates(model, ids, tried = []) {
  const list = (ids || []).map(String).filter((id) => id && !/:free$|:batch$|preview|exp|tts|image|audio|embed|live|vision|guard|whisper/i.test(id) && !tried.includes(id));
  const tail = String(model).split("/").pop();
  const out = list.filter((id) => id.split("/").pop() === tail);
  for (const re of FAST_PICKS) out.push(...list.filter((id) => re.test(id) && !out.includes(id)).sort(newerFirst));
  return out;
}
// busy: the last model was overloaded (503), so skip its whole tier (all "-flash" when a
// "-flash" was busy) and go to the next tier, e.g. "-flash-lite", instead of the next version.
export function pickSubstitute(model, ids, tried = [], busy = "") {
  let list = substituteCandidates(model, ids, tried);
  if (busy) {
    const tier = FAST_PICKS.find((re) => re.test(busy));
    if (tier) list = list.filter((id) => !tier.test(id));
  }
  return list[0] || "";
}

export function isMockResponse(configuredMock, routeKind, model) {
  return !!configuredMock || routeKind === "mock" || /neuro-san-mock/.test(model || "");
}

export function browserMockCompletion(messages = [], tools = []) {
  const called = new Set(messages.filter((m) => m?.role === "tool" && m.name).map((m) => m.name));
  const available = (tools || []).map((tool) => tool?.function).filter((fn) => fn?.name);
  const next = available.find((fn) => !called.has(fn.name));
  const lastUser = [...messages].reverse().find((m) => m?.role === "user");
  const request = typeof lastUser?.content === "string" ? lastUser.content : JSON.stringify(lastUser?.content || "");
  if (next) {
    const args = {};
    const schema = next.parameters || {};
    for (const name of schema.required || []) args[name] = request;
    for (const name of ["request", "inquiry", "search_terms", "query", "input"]) {
      if (schema.properties?.[name] || (schema.required || []).includes(name)) args[name] ??= request;
    }
    return {
      content: "",
      toolCalls: [{
        id: `call_${next.name}`,
        type: "function",
        function: { name: next.name, arguments: JSON.stringify(args) },
      }],
      finishReason: "tool_calls",
      usage: null,
      model: "neuro-san-mock-browser",
    };
  }
  const results = messages.filter((m) => m?.role === "tool").map((m) => String(m.content || ""));
  const content = results.length
    ? `(mock summary) Based on the tools I consulted: ${results.join(" ").slice(0, 1200)}`
    : "(mock) I have no grounded tool output to summarize for this request.";
  return { content, toolCalls: [], finishReason: "stop", usage: null, model: "neuro-san-mock-browser" };
}

//
// In production this is @langchain/openai's ChatOpenAI pointed at a router base
// URL. Here it is a direct fetch to any OpenAI-compatible endpoint (LiteLLM,
// OpenRouter, vLLM, Ollama, Docker Model Runner, or the demo mock router). The
// BYOK key is never put in the URL and is sent only to the chosen router as
// Authorization.

export class LlmClient {
  constructor({ baseUrl, apiKey, trace, mock, publisherFunded }) {
    this.baseUrl = (baseUrl || "").replace(/\/$/, "");
    this.trace = trace;
    this.mock = !!mock;
    // A publisher-funded router is paid for by the site. It needs no key and
    // never receives the visitor's.
    this.publisherFunded = !!publisherFunded;
    this.apiKey = this.publisherFunded ? "" : apiKey || "";
  }

  // messages: [{role, content, tool_calls?, tool_call_id?, name?}]
  // tools: [{type:'function', function:{name, description, parameters}}]
  // onContentDelta: (text) => void  — streamed natural-language tokens
  async chat({ model, messages, tools, origin, parentSpan, onContentDelta, signal, _tried = [] }) {
    model = normalizeModelName(model);
    if (!this.mock && !this.publisherFunded) model = modelForRouter(model, this.baseUrl);
    // A real (non-mock) router with no API key: refuse rather than forward the
    // placeholder "demo" to a live provider (which returns a confusing 401). This
    // happens e.g. when a shared/reloaded URL keeps the proxy router but no saved
    // BYOK profile/key is available in this browser.
    if (!this.mock && !this.publisherFunded && (!this.apiKey || this.apiKey === "demo")) {
      throw new Error(`An AI provider key is required for ${hostOf(this.baseUrl) || "the configured provider"}. Open ⚙ AI model settings, paste your key, then select Save and start. Your key stays in this browser and is sent only to the configured provider.`);
    }
    assertModelForRouter(model, this.mock, hostOf(this.baseUrl));
    const span = this.trace?.start("model_call", {
      parent: parentSpan,
      origin,
      model,
      mock: this.mock,
      routerHost: hostOf(this.baseUrl),
      endpoint: `${this.baseUrl}/chat/completions`,
      keySource: this.publisherFunded ? "none: paid for by this site" : this.apiKey ? "local BYOK (not shown)" : "none",
      toolNames: (tools || []).map((t) => t.function.name),
    });

    const body = {
      model,
      messages,
      stream: true,
    };
    if (tools && tools.length) {
      body.tools = tools;
      body.tool_choice = "auto";
    }

    try {
      if (this.baseUrl === "browser://mock") {
        signal?.throwIfAborted?.();
        const result = browserMockCompletion(messages, tools);
        if (result.content) {
          onContentDelta?.(result.content);
          this.trace?.update(span, { streamChunk: result.content });
        }
        this.trace?.end(span, {
          finishReason: result.finishReason,
          contentChars: result.content.length,
          toolCalls: result.toolCalls.map((t) => t.function.name),
          usage: null,
          mock: true,
          verifiedReal: false,
          respModel: result.model,
          routeKind: "browser-mock",
        });
        return result;
      }
      const headers = {
        "Content-Type": "application/json",
        ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      };
      if (hostOf(this.baseUrl) === "api.anthropic.com") {
        headers["anthropic-dangerous-direct-browser-access"] = "true";
      }
      const resp = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal,
      });
      if (!resp.ok) {
        const txt = await resp.text().catch(() => "");
        // A publisher-funded router's plain-text refusal (its free allowance is used
        // up, say) is written for the visitor, so show it as it is. The trace keeps the
        // status, and an empty body falls back to the usual message.
        if (this.publisherFunded && txt.trim() && (resp.headers.get("Content-Type") || "").startsWith("text/plain")) {
          this.trace?.update(span, { httpStatus: resp.status });
          throw new Error(txt.slice(0, 300));
        }
        // Model hand-off: the provider does not know this model name. Read its list once,
        // pick the same model (or a small fast one), remember it, and retry this turn.
        if (_tried.length < 3 && !this.mock && !this.publisherFunded && (isUnknownModelReply(resp.status, txt) || (_tried.length > 0 && resp.status === 503))) {
          let ids = [];
          try {
            const lr = await fetch(`${this.baseUrl}/models`, { headers: this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}, signal });
            if (lr.ok) ids = ((await lr.json())?.data || []).map((m) => m?.id).filter(Boolean);
          } catch {}
          const sub = pickSubstitute(_tried[0] || model, ids, [..._tried, model], resp.status === 503 ? model : "");
          this.trace?.update(span, { httpStatus: resp.status, modelHandOff: sub ? `${model} -> ${sub}` : `${model}: no match in ${ids.length} models` });
          if (sub && sub !== model) {
            MODEL_SWAPS.set(`${this.baseUrl} ${_tried[0] || model}`, sub);
            this.trace?.end(span, { finishReason: "model_hand_off", substitute: sub });
            return this.chat({ model: sub, messages, tools, origin, parentSpan, onContentDelta, signal, _tried: [..._tried, model] });
          }
          this.trace?.end(span, { finishReason: "model_unavailable" });
          throw new Error(`${hostOf(this.baseUrl)} doesn't offer the model this site uses (${model}), and no close match was found in your account's model list. Open ⚙ AI model settings and pick a model from the list; your key stays in this browser.`);
        }
        // The visitor gets a short message that says what to do. The trace keeps the
        // provider's reply, without the visitor's key if the provider repeats it.
        const httpError = ProviderHttpError.fromReply(resp.status, txt, this.baseUrl, this.apiKey);
        this.trace?.update(span, {
          httpStatus: resp.status,
          responseText: httpError.body,
        });
        throw httpError;
      }

      const routeKind = resp.headers.get("X-Nsdeploy-LLM-Route") || "";
      const result = await this._readSse(resp, onContentDelta, span, signal);
      const respMock = isMockResponse(this.mock, routeKind, result.model);
      this.trace?.end(span, {
        finishReason: result.finishReason,
        contentChars: result.content.length,
        toolCalls: result.toolCalls.map((t) => t.function.name),
        usage: result.usage,
        mock: respMock,
        verifiedReal: !respMock && !!result.model,
        respModel: result.model,
        routeKind,
      });
      return result;
    } catch (err) {
      const friendlyError = ProviderError.friendly(err, this.baseUrl);
      // Trace a stopped call by why its signal stopped it, whatever error the client gave:
      // steering stops it with an AbortError, the message's deadline with a TimeoutError.
      if (signal?.aborted && signal.reason?.name === "AbortError") {
        this.trace?.end(span, { status: "steered", interrupted: true });
      } else {
        this.trace?.fail(span, signal?.aborted ? signal.reason : friendlyError);
      }
      throw friendlyError;
    }
  }

  async _readSse(resp, onContentDelta, span, signal) {
    const reader = resp.body.getReader();
    const cancel = () => reader.cancel(signal?.reason).catch(() => {});
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) {
      await cancel();
      signal.throwIfAborted();
    }
    const dec = new TextDecoder();
    let buf = "";
    let content = "";
    const toolCalls = []; // one slot per call: its index when free, otherwise the next one
    // byIndex: each index (null for none) -> the slot its latest piece went to.
    // byId: each call id -> its slot.
    const slots = { byIndex: new Map(), byId: new Map() };
    let finishReason = null;
    let usage = null;
    let model = null;

    const handleChunk = (json) => {
      if (json.model) model = json.model;
      if (json.usage) usage = json.usage;
      const choice = json.choices?.[0];
      if (!choice) return;
      const delta = choice.delta || {};
      if (delta.content) {
        content += delta.content;
        if (!signal?.aborted) {
          onContentDelta?.(delta.content);
          this.trace?.update(span, { streamChunk: delta.content });
        }
      }
      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = LlmClient.toolCallSlot(toolCalls, tc, slots);
          if (!toolCalls[idx]) toolCalls[idx] = { id: tc.id, type: "function", function: { name: "", arguments: "" } };
          if (tc.id) toolCalls[idx].id = tc.id;
          if (tc.function?.name) toolCalls[idx].function.name += tc.function.name;
          if (tc.function?.arguments) toolCalls[idx].function.arguments += tc.function.arguments;
          // Gemini 3 puts a thought signature here. It rejects the next request unless
          // the signature comes back on the same call, so keep the field as received.
          if (tc.extra_content) toolCalls[idx].extra_content = tc.extra_content;
        }
      }
      if (choice.finish_reason) finishReason = choice.finish_reason;
    };

    try {
      for (;;) {
        const { value, done } = await reader.read();
        signal?.throwIfAborted();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line || !line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (payload === "[DONE]") continue;
          try {
            handleChunk(JSON.parse(payload));
          } catch {
            /* ignore malformed keep-alive lines */
          }
        }
      }
    } finally {
      signal?.removeEventListener("abort", cancel);
    }

    // A call with no arguments can arrive as ""; send it back as valid JSON.
    for (const t of toolCalls) if (t && !t.function.arguments.trim()) t.function.arguments = "{}";

    return { content, toolCalls: toolCalls.filter(Boolean), finishReason, usage, model };
  }

  /**
   * Return the slot in toolCalls that one streamed tool-call piece belongs to.
   *
   * A piece with the id of a call already started continues that call, even when pieces
   * of two calls interleave. Otherwise the piece goes to the current call at its index.
   * Most routers number each call and send its id on the first piece. Some routers
   * (LiteLLM, MLflow, older Ollama) number every call 0, so a new id starts a new call.
   * Gemini sends no index (or index null), sometimes with an empty id, so with no index a
   * second function name starts a new call too. A new call takes the slot its index names
   * when that slot is free, so calls keep the router's order even if they start out of order.
   *
   * :param toolCalls: The calls put together so far, one per slot.
   * :param piece: One entry of a chunk's delta.tool_calls.
   * :param slots: This stream's lookups, updated here. byIndex maps each index (null for
   *     pieces with no index) to the slot its latest piece went to, and byId maps each call
   *     id to its slot, so no lookup scans toolCalls.
   * :return: The slot number.
   */
  static toolCallSlot(toolCalls, piece, slots) {
    const index = Number.isInteger(piece.index) ? piece.index : null;
    let slot = piece.id ? slots.byId.get(piece.id) : undefined;
    if (slot === undefined) {
      slot = slots.byIndex.get(index);
      const call = slot === undefined ? undefined : toolCalls[slot];
      // A new id starts a new call. With no index, so does a second name: numbered pieces
      // may split a name, but a call with no index sends its name once.
      const secondName = index === null && piece.function?.name && call?.function?.name;
      if (!call || (piece.id && call.id) || secondName) {
        // A reused index, or no index, puts the new call at the end.
        slot = index !== null && !toolCalls[index] ? index : toolCalls.length;
      }
    }
    slots.byIndex.set(index, slot);
    // The caller gives the call this id, so later pieces with it find the call here.
    if (piece.id) slots.byId.set(piece.id, slot);
    return slot;
  }
}
