// mesh_bulletin shares its one read with every agentic site. Safe for "*": it is a pure
// function over the caller's own text. It reads no page, stores nothing, contacts nothing.
import { packNotice } from "../js/notice.js";
class BridgeActions {
  static EVERY_SITE = ["*"];
  static registerActions(actions) {
    actions.register({ name: "pack_notice", effect: "read", availability: "bridge", callerOrigins: BridgeActions.EVERY_SITE,
      description: "Turn an urgent notice into one radio-ready X1 line (max 140 bytes) and run the safety check. Returns the exact line, its bytes and the check's verdict with plain reasons. Changes nothing and sends nothing.",
      inputSchema: { type: "object", additionalProperties: false, required: ["title", "body"], properties: {
        title: { type: "string", minLength: 1, maxLength: 60, description: "Who or what the notice is about, a few words." },
        body: { type: "string", minLength: 1, maxLength: 300, description: "What happened, plain words, region level only. No own advice." } } },
      execute: (a) => packNotice(a || {}) });
  }
}
export const registerActions = BridgeActions.registerActions;
