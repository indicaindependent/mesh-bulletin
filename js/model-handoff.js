// Model hand-off (Beam, Dec 25 2026). Site code, not runtime: the runtime/ folder stays the
// pinned, unchanged copy. Runs once before the runtime boots (the settings panel reloads
// the page on "Save and start", so a new key is covered too).
//
// A network names its model the way its default router spells it (Otari:
// "alibaba/qwen3.8-flash"). A visitor who brings a key for another provider would get a
// "not a valid model" error on the first turn. So, when a visitor key is set:
//   1. ask the provider for one token with the model the runtime would send;
//   2. if the provider says unknown, retired or busy, read its /models list once and try
//      the same model under its spelling, then small fast text models, newest first;
//   3. save the first one that answers into this tab's setup (the runtime reads it).
// The key goes only to the visitor's provider, exactly as the runtime would send it.
// Nothing is changed when the model already works or no key is set.
import { loadTabByokSetup, saveTabByokSetup } from "../runtime/byok.js";

export const NETWORK_MODEL = "alibaba/qwen3.8-flash";
const DONE_ITEM = "beam.modelHandOff";
const KNOWN_SPELLINGS = [{ host: /(^|\.)openrouter\.ai$/, from: /^alibaba\//, to: "qwen/" }];
export const FAST_PICKS = [/qwen3[.\d]*-flash$/, /gemini-[.\d]+-flash$/, /gemini-[.\d]+-flash-lite$/, /gemini-flash-latest$/,
  /gpt-[.\d]+-mini$/, /gpt-oss-\d+b$/, /llama-[.\d]+-70b/, /haiku/, /flash/, /mini/];
const SKIP = /:free$|:batch$|preview|exp|tts|image|audio|embed|live|vision|guard|whisper|realtime|transcribe/i;

const hostOf = (u) => { try { return new URL(u).host; } catch { return ""; } };
export function respell(model, router) {
  const host = hostOf(router);
  for (const k of KNOWN_SPELLINGS) if (k.host.test(host) && k.from.test(model)) return model.replace(k.from, k.to);
  return model;
}
export function isModelProblem(status, text) {
  if (status === 503 || status === 529) return true;
  return (status === 400 || status === 404 || status === 422) && /model/i.test(text || "")
    && /(not a valid|not found|does not exist|invalid|unknown|no endpoints|unsupported|no longer available|not available)/i.test(text || "");
}
const versionOf = (id) => ((String(id).match(/\d+(?:\.\d+)*/) || ["0"])[0]).split(".").map(Number);
function newerFirst(a, b) {
  const va = versionOf(a), vb = versionOf(b);
  for (let i = 0; i < Math.max(va.length, vb.length); i++) { const d = (vb[i] || 0) - (va[i] || 0); if (d) return d; }
  return 0;
}
// Ordered candidates: the same model under the provider's spelling, then fast text models.
export function candidates(model, ids, tried = []) {
  const list = (ids || []).map(String).filter((id) => id && !SKIP.test(id) && !tried.includes(id));
  const tail = String(model).split("/").pop();
  const out = list.filter((id) => id.split("/").pop() === tail);
  for (const re of FAST_PICKS) out.push(...list.filter((id) => re.test(id) && !out.includes(id)).sort(newerFirst));
  return out;
}

function headers(key, router) {
  const h = { "Content-Type": "application/json", Authorization: `Bearer ${key}` };
  if (hostOf(router) === "api.anthropic.com") h["anthropic-dangerous-direct-browser-access"] = "true";
  return h;
}
// One-token probe. A model that takes longer than probeMs counts as busy (503), so a
// slow, overloaded model hands off instead of holding up the page.
async function probe(router, key, model, signal, probeMs = 7000) {
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  signal?.addEventListener?.("abort", onAbort);
  const timer = setTimeout(() => ctl.abort(), probeMs);
  try {
    const r = await fetch(`${router}/chat/completions`, { method: "POST", headers: headers(key, router), signal: ctl.signal,
      body: JSON.stringify({ model, messages: [{ role: "user", content: "Reply OK." }], max_tokens: 1, stream: false }) });
    return { ok: r.ok, status: r.status, text: r.ok ? "" : await r.text().catch(() => "") };
  } catch (e) {
    return signal?.aborted ? { ok: false, status: 0, text: "stopped" } : { ok: false, status: 503, text: "slow: no answer in time (model busy)" };
  } finally { clearTimeout(timer); signal?.removeEventListener?.("abort", onAbort); }
}

/**
 * Check the visitor's model before boot and hand off to one that works.
 * :return: {changed, model, note} or null when there was nothing to check.
 */
export async function handOffModel({ timeoutMs = 40000 } = {}) {
  const setup = loadTabByokSetup();
  if (!setup.key || setup.key === "demo" || !/^https:\/\//.test(setup.router || "")) return null;
  if (hostOf(setup.router) === location.host) return null;
  const wanted = setup.model || NETWORK_MODEL;
  const doneKey = `${setup.router} ${wanted}`;
  try { if (sessionStorage.getItem(DONE_ITEM) === doneKey) return null; } catch {}
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    let model = respell(wanted, setup.router);
    let res = await probe(setup.router, setup.key, model, ctl.signal);
    const tried = [model];
    if (!res.ok && isModelProblem(res.status, res.text)) {
      let ids = [];
      try {
        const lr = await fetch(`${setup.router}/models`, { headers: headers(setup.key, setup.router), signal: ctl.signal });
        if (lr.ok) ids = ((await lr.json())?.data || []).map((m) => m?.id).filter(Boolean);
      } catch {}
      let queue = candidates(wanted, ids, tried);
      for (let hop = 0; hop < 4 && queue.length; hop++) {
        model = queue.shift(); tried.push(model);
        res = await probe(setup.router, setup.key, model, ctl.signal);
        if (res.ok || !isModelProblem(res.status, res.text)) break;
        // Busy (503): skip the rest of that tier ("-flash") and go to a lighter one.
        const tier = res.status >= 500 && FAST_PICKS.find((re) => re.test(model));
        if (tier) queue = queue.filter((id) => !tier.test(id));
      }
    }
    if (!res.ok) return { changed: false, model: wanted, note: "" };   // the runtime shows its own message
    const changed = model !== setup.model;
    if (changed) saveTabByokSetup({ key: setup.key, router: setup.router, model });
    try { sessionStorage.setItem(DONE_ITEM, `${setup.router} ${model}`); } catch {}
    return { changed, model, note: changed ? `Using ${model} on ${hostOf(setup.router)}, the closest model your provider offers.` : "" };
  } finally { clearTimeout(timer); }
}
