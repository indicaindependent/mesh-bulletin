// WarHeatMap Beam: Beam Bulletin Format v1 (BBF1) packer and safety guard. v0.2.1 (Max PASS + imperative-start fix)
// Pure functions, no network, no LLM. The model may PROPOSE wording; this code DISPOSES.
// v0.2 (Dec 25 2026): hardened after Max Headroom's fuzz (FAIL 15/15 on v0.1) and Calliope's "St." finding.
// Plan: WARHEATMAP_BEAM_PLAN_v3.0_FINAL_20261225.md sections 4.2, 4.3, 5.

export const MAX_BYTES = 140;          // design budget; real limit measured on hardware in M3
export const SHORT_BYTES = 110;        // short profile if the radio limit proves lower
export const MIN_AGE_HOURS = 3;        // Pete decision 2 (Dec 25 2026)

const enc = new TextEncoder();
export function byteLen(s) { return enc.encode(String(s)).length; }

// ---------- normalisation and character policy (Max fix 1, 2) ----------
// Refused outright, never silently stripped: zero-width, bidi controls, C0/C1 controls, line/para separators.
const HIDDEN = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/u;
// Any letter that is not Latin script (Cyrillic, Greek, Arabic, CJK...) fails closed until the translation lane re-guards it.
const NON_LATIN_LETTER = /(?=\p{L})[^\p{Script=Latin}]/u;
export function normalize(s) { return String(s ?? "").normalize("NFKC"); }

/** Character-level check shared by every line Beam may transmit. Returns reasons[]. */
export function charReasons(s) {
  const r = [];
  if (HIDDEN.test(s)) r.push("hidden or control characters");
  if (NON_LATIN_LETTER.test(normalize(s))) r.push("non-Latin text must pass the translation guard first");
  return r;
}

/** Stable 4-char uppercase ID from the warheatmap event id (checkable on warheatmap.app). */
export function shortId(eventId) {
  let h = 2166136261 >>> 0;
  for (const ch of String(eventId)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 4; i++) { out += A[h % 32]; h = Math.floor(h / 32); }
  return out;
}

function hhmmUTC(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return null;
  return String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0") + " UTC";
}

const HAS_QUOTE = /["“”]/;

/**
 * Pack one bulletin. Human words first, codes last; the parser reads the tail.
 * event: {id, region_name, verified, sources, time_utc}; text: the human sentence(s).
 */
export function pack(event, text, { maxBytes = MAX_BYTES } = {}) {
  if (!event || !event.id) return { ok: false, reason: "no event id" };
  const t = hhmmUTC(event.time_utc);
  if (!t) return { ok: false, reason: "event has no valid time" };
  const tail = ` ${t} | ${event.verified ? "verified" : "UNVERIFIED"}, ${Number(event.sources) || 0} src | ${shortId(event.id)}`;
  const head = `${normalize(event.region_name)}: `;
  let body = normalize(text).replace(/[ \t]+/g, " ").trim();
  if (!body) return { ok: false, reason: "empty text" };
  let line = head + body + tail;
  if (byteLen(line) > maxBytes) {
    // Max fix 6: never trim inside a quotation; refuse instead.
    if (HAS_QUOTE.test(body)) return { ok: false, reason: "too long, and trimming would cut a quote" };
    const words = body.split(" ");
    while (words.length > 1 && byteLen(head + words.join(" ") + "…" + tail) > maxBytes) words.pop();
    body = words.join(" ") + "…";
    line = head + body + tail;
    if (byteLen(line) > maxBytes) return { ok: false, reason: `cannot fit in ${maxBytes} bytes` };
  }
  return { ok: true, line, bytes: byteLen(line) };
}

// ---------- content rules (Max fix 3, 4, 8; Calliope St./Ave./Rd.) ----------
const NUMW = "(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|a few|few|several|a couple of|couple of|half a)";
const NUM = `(?:\\d+(?:[.,]\\d+)?|${NUMW}(?:[\\s-]+${NUMW})*)`;
const UNIT = "(?:km|kms|kilomet(?:er|re)s?|miles?|mi|m|met(?:er|re)s?|yards?|blocks?)";
const DIR = "(?:north|south|east|west|northeast|northwest|southeast|southwest|from|of|outside|away from|past)";
const LOCATION_RULES = [
  // decimal pairs, hemisphere-prefixed or suffixed decimals
  /-?\d{1,3}\.\d{2,}\s*[,;/\s]\s*-?\d{1,3}\.\d{2,}/,
  /\b[NSEW]\s?\d{1,3}\.\d+/i, /\b\d{1,3}\.\d+\s?[NSEW]\b/i,
  // DMS with or without the degree sign: "49 59 N", "49°59'N"
  /\b\d{1,3}(?:\s*[°º]\s*|\s+)\d{1,2}(?:\s*['′]\s*|\s+)?(?:\d{1,2}(?:\.\d+)?\s*["″]?\s*)?[NSEW]\b/i,
  /\b\d{1,3}\s*[°º]/,
  // MGRS / UTM grid, plus codes, what3words
  /\b\d{1,2}[C-HJ-NP-X]\s?[A-HJ-NP-Z]{2}\s?\d{4,10}\b/i,
  /\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}\b/i,
  /\/\/\/\s?[a-z]+\.[a-z]+\.[a-z]+/i,
  /\b(?:lat|lon|long|latitude|longitude|coordinates?|grid|mgrs|utm|geo:)\b/i,
  // spelled coordinates: "forty nine point nine nine north"
  new RegExp(`\\b${NUMW}(?:[\\s-]+${NUMW})*\\s+point\\s+${NUMW}`, "i"),
  // distances from a place: "5 km north of", "two kilometres north of", "a few miles from"
  new RegExp(`\\b${NUM}\\s*${UNIT}\\s+${DIR}\\b`, "i"),
];
const OBJ = "(?:hospital|clinic|school|university|factory|plant|refinery|base|airbase|airfield|airport|depot|warehouse|substation|bridge|checkpoint|station|market|mall|port|harbou?r|building|tower|church|mosque|cathedral|stadium|hotel|dam|barracks|headquarters|hq)";
const PROPER = "(?<![:.!?]\\s|^|\\n)(?:[A-Z][\\p{L}'’-]+)";
const NAMED_RULES = [
  // proper noun + object: "Kupiansk bridge", "Okhmatdyt hospital"
  new RegExp(`${PROPER}\\s+${OBJ}\\b`, "u"),
  // object + number: "Hospital No. 7", "school 12", "building #3"
  new RegExp(`\\b${OBJ}\\s+(?:No\\.?\\s*|#\\s*|number\\s+)?\\d+\\b`, "i"),
  // number + object: "Station 5"? (covered) ; "No. 7 hospital"
  new RegExp(`\\bNo\\.?\\s*\\d+\\s+${OBJ}\\b`, "i"),
  // streets and squares, words or abbreviations after a proper noun; Calliope: "St." "Ave." "Rd."
  new RegExp(`${PROPER}\\s+(?:street|avenue|road|lane|boulevard|square|highway|alley|drive|prospekt|prospect|embankment)\\b`, "iu"),
  new RegExp(`[A-Z][\\p{L}'’-]+\\s+(?:[Ss]t|[Aa]ve|[Rr]d|[Bb]lvd|[Ll]n|[Ss]q|[Hh]wy|[Dd]r|[Pp]r)\\.(?=\\s|$|,|;)`, "u"),
  // districts/blocks with numbers
  /\b(?:district|block|sector|microdistrict|quarter|zone)\s+(?:No\.?\s*)?\d+\b/i,
  // a single site picked out by a determiner or possessive (Max 6b2ea881): "the old central main railway station",
  // "The central railway station was hit", "Gaza's central railway station". Plurals and "a hospital" still pass.
  new RegExp(`\\b(?:the|this|that|these|those)\\s+(?:[\\p{L}'’-]+\\s+){0,4}${OBJ}\\b`, "iu"),
  new RegExp(`\\b(?:these|those)\\s+(?:[\\p{L}'’-]+\\s+){0,4}${OBJ}s?\\b`, "iu"),
  new RegExp(`[\\p{L}]+['’]s\\s+(?:[\\p{L}'’-]+\\s+){0,3}${OBJ}\\b`, "iu"),
];
const MOVEMENT = /\b(?:armou?red\s+(?:columns?|vehicles?|convoys?|units?)|tanks?\s+(?:moving|heading|advancing|seen|spotted|massing)|(?:moving|heading|advancing|driving|rolling)\s+(?:north|south|east|west)\w*|columns?\b[^.]{0,30}\b(?:moving|heading|advancing)|convoy|columns? of|troops? (?:are|were|is|was) (?:at|near|moving|massing)|positions? (?:at|near)|battalion|brigade|regiment|moving toward|advancing (?:on|toward|towards)|heading (?:to|toward|towards)|deploying|deployed to|massing near)\b/i;
// Max 6b2ea881: any military subject within 40 characters of a motion verb or compass word, either order.
const capw = (w) => `[${w[0].toUpperCase()}${w[0]}]${w.slice(1)}`;
const MIL = `(?:${["forces","troops","units","guns","artillery","columns?","convoys?","armou?r","armou?red","vehicles","tanks?","soldiers","battalions?","brigades?","infantry","howitzers?","paratroopers?","marines?","drone teams?","drone operators?","warships?","ships?","fleets?","vessels?","frigates?","aircraft","jets?","helicopters?"].map(capw).join("|")})`;
const MOVE_VERB = `(?:${["moving","moved","heading","advancing","advanced","pushing","pushed","repositioning","repositioned","redeploying","redeployed","massing","massed","rolling","driving","withdrawing","retreating","crossing","crossed","sailing","sailed","flying","flew","landing","landed","dropped","dropping","relocated","relocating","deploying","deployed"].map(capw).join("|")})`;
// compass words lowercase only, so place names like "West Bank" or "South Sudan" are not movement
const MOVE = `(?:${MOVE_VERB}|(?:north|south|east|west)(?:ward|wards|ern|east|west)?)`;
const MOVEMENT2 = new RegExp(`\\b${MIL}\\b[^.]{0,40}\\b${MOVE}\\b|\\b${MOVE}\\b[^.]{0,40}\\b${MIL}\\b`);
const ADVICE = /\b(?:evacuate|evacuation ordered for you|take shelter|shelter now|seek shelter|shelter advised|go to|head to|move to|get to|stay (?:inside|indoors|home|away)|keep away|hide|leave (?:the|your|now|immediately)|advised|urged to|recommended to)\b/i;
// Max re-check (Dec 25, 959fef38): any sentence that STARTS with an imperative verb is advice.
const IMPERATIVE_START = /(?:^|[:.!?;]\s+)(?:take (?:cover|shelter)|go|move|get (?:down|inside|out|in|away)|stay|run|flee|close|head|leave|hide|evacuate|shelter|keep|lock|turn off|switch off)\b/i;
const ADDRESSED = /\b(?:you|your|residents|people|civilians|everyone|families|locals)\b[^.]{0,40}\b(?:must|should|need to|avoid|do not|don't)\b|\b(?:must|should|avoid|do not|don't)\b[^.]{0,25}\b(?:you|your|residents|people|civilians|everyone|families|locals)\b|(?:^|[:.!?]\s+)(?:avoid|do not|don't|never)\b/i;

export function contentReasons(s) {
  const r = [];
  if (LOCATION_RULES.some(re => re.test(s))) r.push("removed exact location (coordinates or distance)");
  if (NAMED_RULES.some(re => re.test(s))) r.push("removed exact location (place or object finer than region)");
  if (MOVEMENT.test(s) || MOVEMENT2.test(s)) r.push("removed movement or unit details");
  return r;
}

/** Remove quotes that are provably the event's recorded official quotes (Max fix 4: provenance, not syntax). */
function stripVerifiedQuotes(s, event) {
  let out = s;
  for (const q of (event && Array.isArray(event.official_quotes) ? event.official_quotes : [])) {
    if (!q || !q.by || !q.text) continue;
    for (const form of [`${q.by}: "${q.text}"`, `${q.by}: “${q.text}”`]) {
      const f = normalize(form);
      if (out.includes(f)) out = out.split(f).join(" ");
    }
  }
  return out;
}

/**
 * Safety guard for a Beam bulletin. Returns {pass, reasons[]} with plain-language reasons (shown to judges).
 * ctx: {fetchedIds:Set, now:Date, minAgeHours}
 */
export function guard(event, line, ctx = {}) {
  const raw = String(line ?? "");
  // Max fix 9: cheap early exits before any regex
  if (byteLen(raw) > MAX_BYTES) return { pass: false, reasons: [`over ${MAX_BYTES} bytes`] };
  const reasons = charReasons(raw);
  const s = normalize(raw);
  const now = ctx.now ? new Date(ctx.now) : new Date();
  const minAge = ctx.minAgeHours ?? MIN_AGE_HOURS;
  if (!event || !event.id) reasons.push("no source event");
  else {
    if (!(ctx.fetchedIds instanceof Set) || !ctx.fetchedIds.has(event.id)) reasons.push("event was not fetched from warheatmap in this run (provenance)");
    if (!event.verified) reasons.push("event is not verified");
    const ageH = (now - new Date(event.time_utc)) / 3600000;
    if (!(ageH >= minAge)) reasons.push(`event is newer than ${minAge} hours`);
  }
  reasons.push(...contentReasons(s));
  const rest = stripVerifiedQuotes(s, event);
  if (ADVICE.test(rest) || ADDRESSED.test(rest) || IMPERATIVE_START.test(rest)) reasons.push("safety advice must be a recorded official quote");
  if (/^X1 /.test(s)) reasons.push("peer marker on a Beam bulletin");
  return { pass: reasons.length === 0, reasons: [...new Set(reasons)] };
}

/** Peer (mesh_bulletin) lines: X1 prefix, V0, no warheatmap ID, no Beam trust words (Max M9, fix 5). */
export function packPeer(title, body, { maxBytes = MAX_BYTES } = {}) {
  const t = String(title ?? ""), b = String(body ?? "");
  const cr = charReasons(t + " " + b);
  if (cr.length) return { ok: false, reason: cr.join("; ") };
  let line = `X1 ${normalize(t).trim()}: ${normalize(b).replace(/\s+/g, " ").trim()} | V0`;
  line = line.replace(/\b(verified|warheatmap|beam)\b/gi, "").replace(/\s{2,}/g, " ").replace(/\s+\|/g, " |");
  if (byteLen(line) > maxBytes) return { ok: false, reason: `peer line over ${maxBytes} bytes` };
  return { ok: true, line, bytes: byteLen(line) };
}

/** Beam broadcasts a peer line ONLY if this passes: same content rules, no provenance/age (Max fix 5). */
export function guardPeer(line) {
  const raw = String(line ?? "");
  if (byteLen(raw) > MAX_BYTES) return { pass: false, reasons: [`over ${MAX_BYTES} bytes`] };
  const s = normalize(raw);
  const reasons = charReasons(raw);
  if (!/^X1 /.test(s) || !/\| V0$/.test(s)) reasons.push("peer line must start X1 and end | V0");
  if (/^X1\s*:/.test(s) || /:\s*\| V0$/.test(s)) reasons.push("peer line needs a title and a body");
  if (/\b(verified|warheatmap|beam)\b/i.test(s)) reasons.push("peer line carries Beam trust words");
  reasons.push(...contentReasons(s));
  if (ADVICE.test(s) || ADDRESSED.test(s) || IMPERATIVE_START.test(s.replace(/^X1 [^:]*:\s*/, ""))) reasons.push("peer lines may not carry safety advice");
  return { pass: reasons.length === 0, reasons: [...new Set(reasons)] };
}

/** Receiver side: the tail is a CLAIM anyone on #beam can forge (Max fix 7). */
export function parseTail(line) {
  const m = /(\d{2}:\d{2}) UTC \| (verified|UNVERIFIED), (\d+) src \| ([A-HJ-NP-Z2-9]{4})$/.exec(String(line));
  return m ? { time: m[1], claimed_verified: m[2] === "verified", claimed_sources: +m[3], id: m[4],
               note: "claimed; check the ID on warheatmap.app" } : null;
}
