// mesh_bulletin: pure function. Turns an urgent notice into a radio-ready X1 line and checks it.
// No network, no key, no page state. Used by this page, its own agent and partner sites (bridge).
import { packPeer, guardPeer, MAX_BYTES } from "./bbf1.js";

export function packNotice({ title, body } = {}) {
  const t = String(title ?? "").slice(0, 60), b = String(body ?? "").slice(0, 300);
  if (!t.trim() || !b.trim()) return { ok: false, reason: "need a short title and a few words of body" };
  const p = packPeer(t, b);
  if (!p.ok) return { ok: false, reason: p.reason };
  const g = guardPeer(p.line);
  return { ok: true, line: p.line, bytes: p.bytes, max_bytes: MAX_BYTES, guard: g,
    note: "X1 lines are unverified community notices. They carry V0 and never Beam's verified marks. The receiving site must check the line again before it sends anything." };
}
