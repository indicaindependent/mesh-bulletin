// mesh_bulletin page actions. Only names in agent-manifest.json actions.agentTools become tools.
import { packNotice } from "./js/notice.js";
class SiteActions {
  static registerActions(actions) { actions.register(SiteActions.pack()); }
  static pack() {
    return { name: "pack_notice", effect: "read",
      description: "Turn an urgent notice into one radio-ready X1 line (max 140 bytes) and run the safety check. Returns the exact line, its bytes and the check's verdict with plain reasons. Changes nothing and sends nothing.",
      inputSchema: { type: "object", additionalProperties: false, required: ["title", "body"], properties: {
        title: { type: "string", minLength: 1, maxLength: 60, description: "Who or what the notice is about, a few words." },
        body: { type: "string", minLength: 1, maxLength: 300, description: "What happened, plain words, region level only. No own advice." } } },
      execute: (a) => packNotice(a || {}) };
  }
}
export const registerActions = SiteActions.registerActions;
