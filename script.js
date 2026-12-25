// mesh_bulletin manual form: same function the agent and partner sites use.
import { packNotice } from "./js/notice.js";
const $ = (s) => document.querySelector(s);
function run(ev) {
  ev?.preventDefault();
  const r = packNotice({ title: $("#n-title").value, body: $("#n-body").value });
  const out = $("#n-out"), v = $("#n-verdict");
  if (!r.ok) { out.textContent = ""; v.dataset.state = "block"; v.textContent = r.reason; return; }
  out.textContent = r.line;
  v.dataset.state = r.guard.pass ? "pass" : "block";
  v.textContent = `${r.bytes} of ${r.max_bytes} bytes. ` + (r.guard.pass ? "Check passed." : "Check said no: " + r.guard.reasons.join("; "));
}
if (typeof document !== "undefined") { $("#n-form").addEventListener("submit", run); run(); }
