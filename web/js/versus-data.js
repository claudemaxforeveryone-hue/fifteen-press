import { cleanLook, lookOf } from "./look.js";

// What 1v1 remembers on this device: two ratings, the race log, the friends list and a few options.
// One localStorage entry. Nothing here leaves the device except the name, friend code and rating a friend is shown.

const KEY = "fifteen.versus.v2";
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0 O 1 I L
export const FRIEND_CODE_LEN = 8;
export const START_ELO = 1000;
export const ELO_K = 32;
export const MAX_FRIENDS = 30;
const MAX_LOG = 600;

export const SIZES = [3, 4, 5, 6, 7, 8, 9, 10];
export const SIZES_OLD = [3, 4, 5]; // all that 5.8 knows
export const TARGETS = [0, 1, 2, 3, 5, 7, 10]; // the buttons: first to this many rounds, 0 = single rounds
export const TARGETS_OLD = [0, 2, 3, 5, 7];
export const MAX_TARGET = 50; // any whole number up to this can be typed in
export const LEADS = [3, 5, 10, 15, 30]; // countdown seconds
export const LEADS_V3 = [3, 5, 10, 15]; // all that 5.8.1 knows
export const LEADS_OLD = [3, 5]; // all that 5.8.0 knows
// 5.9: what kind of round it is, and the extras a room can switch on
export const MODES = ["race", "grief", "opt", "fog", "power", "ladder", "blitz", "sab"]; // 5.10 also had "relay", gone in 5.12
export const MODES_V5 = ["race", "grief", "opt", "fog", "power", "ladder"]; // all that 5.10 and 5.11 know
export const MODES_V4 = ["race", "grief", "opt"]; // all that 5.9 knows
export const OPT_SIZES = [3, 4]; // the boards the solver knows the true shortest answer for
export const HEADS = [0, 2, 5, 10, 20, 30]; // head start, seconds
export const CAPS = [0, 30, 60, 120, 300, 600]; // a round ends for anyone still solving after this many seconds, 0 = never
export const PACES = ["slow", "normal", "fast"]; // how quickly grief charges arrive
export const LIMITS = [30, 60, 120, 180, 300]; // seconds to find the shortest solution in
// 5.10: a ladder climbs from `from` to `top`, a board at a time. swap and mate belonged to relay rounds, which 5.12 took
// out: they are still carried so a room reads the same to a friend on 5.10 or 5.11
export const LADDER_FROM = [3, 4, 5, 6, 7, 8, 9];
export const LADDER_TOP = [4, 5, 6, 7, 8, 9, 10];
export const SWAPS = [5, 10, 20];
export const MATES = ["wick", "lantern", "kiln", "furnace", "nova"];
export const V5_OFF = { from: 3, top: 5, swap: 10, mate: "lantern", look: 0, lookIn: true };
// 5.13: a forced look (see look.js). Off, for a friend who has never heard of it
export const V6_OFF = { look: 0, lookIn: true };
// everything 5.9 added, switched off: what a room looks like to an older version
export const V4_OFF = { mode: "race", hs: 0, hsFor: "guest", cap: 0, blind: false, pace: "normal", limit: 60 };

function blank() {
  return {
    fc: "",
    elo: { friends: START_ELO, engine: START_ELO },
    peak: { friends: START_ELO, engine: START_ELO },
    log: [],
    matches: { w: 0, l: 0 },
    friends: [],
    prefs: { sounds: true, fx: true, online: true },
    room: Object.assign({ N: 4, to: 0, lead: 3, peek: true, rated: true }, V4_OFF, V5_OFF),
    rev: 1, // 1 = 5.8.1: the board is on show during the countdown unless it was turned off since
  };
}

let data = null;

export function randomCode(len) {
  let out = "";
  const buf = new Uint32Array(len);
  crypto.getRandomValues(buf);
  for (let i = 0; i < len; i++) out += CODE_CHARS[buf[i] % CODE_CHARS.length];
  return out;
}

export function isFriendCode(text) {
  return typeof text === "string" && text.length === FRIEND_CODE_LEN && [...text].every((ch) => CODE_CHARS.includes(ch));
}

// a pasted friend link works as well as the bare code
export function cleanFriendCode(text) {
  const raw = String(text || "");
  const m = /versus\/add\/([A-Za-z0-9]+)/.exec(raw);
  const code = (m ? m[1] : raw).toUpperCase().replace(/[^A-Z0-9]/g, "");
  return isFriendCode(code) ? code : "";
}

export function cleanName(text) {
  return String(text || "")
    .replace(/[\u0000-\u001f<>]/g, "")
    .trim()
    .slice(0, 20);
}

export function cleanElo(x) {
  const n = Math.round(Number(x));
  return Number.isFinite(n) ? Math.max(0, Math.min(4000, n)) : START_ELO;
}

export function cleanRoom(room, base) {
  const out = Object.assign({}, base || blank().room);
  if (!room || typeof room !== "object") return out;
  if (SIZES.includes(room.N)) out.N = room.N;
  if (Number.isInteger(room.to) && room.to >= 0 && room.to <= MAX_TARGET) out.to = room.to;
  if (LEADS.includes(room.lead)) out.lead = room.lead;
  if (typeof room.peek === "boolean") out.peek = room.peek;
  if (typeof room.rated === "boolean") out.rated = room.rated;
  if (MODES.includes(room.mode)) out.mode = room.mode;
  if (HEADS.includes(room.hs)) out.hs = room.hs;
  if (room.hsFor === "host" || room.hsFor === "guest") out.hsFor = room.hsFor;
  if (CAPS.includes(room.cap)) out.cap = room.cap;
  if (typeof room.blind === "boolean") out.blind = room.blind;
  if (PACES.includes(room.pace)) out.pace = room.pace;
  if (LIMITS.includes(room.limit)) out.limit = room.limit;
  if (LADDER_FROM.includes(room.from)) out.from = room.from;
  if (LADDER_TOP.includes(room.top)) out.top = room.top;
  if (SWAPS.includes(room.swap)) out.swap = room.swap;
  if (MATES.includes(room.mate)) out.mate = room.mate;
  if (room.look != null) out.look = cleanLook(room.look);
  if (typeof room.lookIn === "boolean") out.lookIn = room.lookIn;
  // a climb goes up: at least two boards
  if (out.top <= out.from) out.top = out.from + 1;
  // the shortest solution is only known for the small boards
  if (out.mode === "opt" && !OPT_SIZES.includes(out.N)) out.N = 4;
  return out;
}

const nearest = (list, x) => list.reduce((best, v) => (Math.abs(v - x) < Math.abs(best - x) ? v : best), list[0]);

/** The same room, cut down to what a friend on 5.8 can play. */
export function oldRoom(room) {
  return Object.assign({}, room, V4_OFF, V5_OFF, {
    N: SIZES_OLD.includes(room.N) ? room.N : 5,
    to: TARGETS_OLD.includes(room.to) ? room.to : nearest(TARGETS_OLD.slice(1), room.to),
    lead: LEADS_V3.includes(room.lead) ? room.lead : 15,
  });
}

/** The same room, cut down to what a friend on 5.9 can play: its three kinds of round. */
export function v4Room(room) {
  return Object.assign({}, room, V5_OFF, { mode: MODES_V4.includes(room.mode) ? room.mode : "race" });
}

/**
 * The same room for a friend on 5.12, who has no forced look. An exclusive look becomes the nearest thing they
 * know, an inspection; an inclusive one a countdown with the board hidden.
 */
export function v6Room(room) {
  if (!lookOf(room)) return Object.assign({}, room, V6_OFF);
  return Object.assign({}, room, V6_OFF, { peek: !room.lookIn });
}

/** The same room, cut down to what a friend on 5.10 or 5.11 can play: no blitz, no sabotage. */
export function v5Room(room) {
  return Object.assign(v6Room(room), { mode: MODES_V5.includes(room.mode) ? room.mode : "race" });
}

/** The board a round starts on: a ladder starts at the bottom of its climb. */
export const firstBoard = (room) => (room.mode === "ladder" ? room.from : room.N);

/** Do rounds in this room count for the ratings? Only a plain race on level terms does. */
export function rateable(room) {
  return room.mode === "race" && !room.hs && !room.blind;
}

export function load() {
  if (data) return data;
  const d = blank();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && typeof raw === "object") {
      if (isFriendCode(raw.fc)) d.fc = raw.fc;
      for (const k of ["friends", "engine"]) {
        if (raw.elo && raw.elo[k] != null) d.elo[k] = cleanElo(raw.elo[k]);
        d.peak[k] = Math.max(d.elo[k], raw.peak && raw.peak[k] != null ? cleanElo(raw.peak[k]) : 0);
      }
      if (Array.isArray(raw.log)) d.log = raw.log.filter((x) => x && typeof x === "object").slice(-MAX_LOG);
      if (raw.matches) d.matches = { w: raw.matches.w | 0, l: raw.matches.l | 0 };
      if (Array.isArray(raw.friends))
        d.friends = raw.friends
          .filter((f) => f && isFriendCode(f.fc))
          .slice(0, MAX_FRIENDS)
          // av: the friend's picture as two words. it is checked against the known set wherever it is drawn
          .map((f) => ({ fc: f.fc, name: cleanName(f.name), elo: f.elo != null ? cleanElo(f.elo) : null, added: Number(f.added) || 0, told: !!f.told, av: f.av && typeof f.av === "object" ? { k: String(f.av.k).slice(0, 8), m: String(f.av.m || "").slice(0, 16), t: String(f.av.t || "").slice(0, 16) } : null }));
      if (raw.prefs) for (const k of Object.keys(d.prefs)) if (typeof raw.prefs[k] === "boolean") d.prefs[k] = raw.prefs[k];
      d.room = cleanRoom(raw.room, d.room);
      if ((raw.rev | 0) < 1) d.room.peek = true; // saved by 5.8.0, where hidden was only the default
    }
  } catch (e) {
    /* nothing saved yet, or a private window */
  }
  if (!d.fc) {
    d.fc = randomCode(FRIEND_CODE_LEN);
    data = d;
    save();
  }
  data = d;
  return data;
}

export function save() {
  if (!data) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch (e) {
    /* private window: this sitting still works */
  }
}

/* ---------- rating ---------- */

export function expected(mine, theirs) {
  return 1 / (1 + 10 ** ((theirs - mine) / 400));
}
// score: 1 win, 0.5 draw, 0 loss
export function eloDelta(mine, theirs, score) {
  return Math.round(ELO_K * (score - expected(mine, theirs)));
}

/**
 * Log one finished round.
 * race: { kind: "friends"|"engine", opp, id, N, result: "w"|"l"|"d", ms, oppMs, moves, oppElo, rated,
 *         mode: "race"|"grief"|"opt", oppMoves, optimal, held }
 * In an optimal round ms and oppMs are 0 and moves / oppMoves are the two solution lengths.
 * Returns { delta, rating } (delta 0 when the round was not rated).
 */
export function recordRace(race) {
  const d = load();
  const kind = race.kind === "engine" ? "engine" : "friends";
  let delta = 0;
  if (race.rated && race.oppElo != null) {
    const score = race.result === "w" ? 1 : race.result === "l" ? 0 : 0.5;
    delta = eloDelta(d.elo[kind], race.oppElo, score);
    d.elo[kind] = cleanElo(d.elo[kind] + delta);
    d.peak[kind] = Math.max(d.peak[kind], d.elo[kind]);
  }
  const row = {
    t: Date.now(),
    k: kind === "engine" ? "e" : "f",
    o: cleanName(race.opp) || "Friend",
    id: race.id || "",
    N: race.N,
    r: race.result,
    ms: race.ms > 0 ? Math.round(race.ms) : 0,
    oms: race.oppMs > 0 ? Math.round(race.oppMs) : 0,
    m: race.moves | 0,
    d: delta,
    e: race.rated ? d.elo[kind] : null,
  };
  // 5.9: only written when they say something, so a plain race row is the same as it always was
  if (race.mode === "grief") row.md = "g";
  else if (race.mode === "fog") row.md = "f";
  else if (race.mode === "power") row.md = "p";
  else if (race.mode === "ladder") row.md = "l"; // N is the top board of the climb
  else if (race.mode === "sab") row.md = "s";
  else if (race.mode === "blitz") {
    // no times: m and om are the boards each of us solved
    row.md = "b";
    row.om = race.oppMoves | 0;
  }
  else if (race.mode === "opt") {
    row.md = "o";
    row.om = race.oppMoves | 0;
    if (race.optimal > 0) row.op = race.optimal | 0;
  }
  if (race.held > 0) row.hs = race.held | 0; // I sat out this many seconds of a head start
  d.log.push(row);
  if (d.log.length > MAX_LOG) d.log.splice(0, d.log.length - MAX_LOG);
  save();
  return { delta, rating: d.elo[kind] };
}

export function recordMatch(won) {
  const d = load();
  if (won) d.matches.w++;
  else d.matches.l++;
  save();
}

export function clearStats() {
  const d = load();
  d.log = [];
  d.matches = { w: 0, l: 0 };
  d.elo = { friends: START_ELO, engine: START_ELO };
  d.peak = { friends: START_ELO, engine: START_ELO };
  save();
}

/* ---------- friends ---------- */

export function friend(fc) {
  return load().friends.find((f) => f.fc === fc) || null;
}
export function addFriend(fc, name) {
  const d = load();
  if (!isFriendCode(fc) || fc === d.fc) return null;
  let f = friend(fc);
  if (f) {
    if (name) f.name = cleanName(name);
  } else {
    if (d.friends.length >= MAX_FRIENDS) return null;
    f = { fc, name: cleanName(name), elo: null, added: Date.now(), told: false };
    d.friends.push(f);
  }
  save();
  return f;
}
export function removeFriend(fc) {
  const d = load();
  d.friends = d.friends.filter((f) => f.fc !== fc);
  save();
}

/* ---------- reading the log ---------- */

const median = (xs) => {
  if (!xs.length) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// a time that stands as a solve time: a race or a grief round on level terms, not fog, a ladder or a shared board
const timed = (x) => x.ms > 0 && (!x.md || x.md === "g") && !x.hs;

/** Totals for a set of log rows. */
export function tally(rows) {
  const out = { n: rows.length, w: 0, l: 0, d: 0, best: 0, mean: 0, median: 0, tps: 0, streak: 0, bestStreak: 0 };
  const times = [];
  let moves = 0,
    moveMs = 0,
    run = 0;
  for (const x of rows) {
    if (x.r === "w") {
      out.w++;
      run++;
      if (run > out.bestStreak) out.bestStreak = run;
    } else {
      if (x.r === "l") out.l++;
      else out.d++;
      run = 0;
    }
    if (timed(x)) {
      times.push(x.ms);
      if (x.m > 0) {
        moves += x.m;
        moveMs += x.ms;
      }
    }
  }
  out.streak = run;
  if (times.length) {
    out.best = Math.min(...times);
    out.mean = times.reduce((a, b) => a + b, 0) / times.length;
    out.median = median(times);
  }
  if (moveMs) out.tps = moves / (moveMs / 1000);
  out.rate = out.n ? out.w / out.n : 0;
  return out;
}

/** Head to head, newest opponent first. Rows: { key, name, kind, n, w, l, d, best, last } */
export function rivals(rows) {
  const map = new Map();
  for (const x of rows) {
    const key = x.k + ":" + (x.id || x.o);
    let r = map.get(key);
    if (!r) map.set(key, (r = { key, id: x.id || "", name: x.o, kind: x.k, n: 0, w: 0, l: 0, d: 0, best: 0, last: 0 }));
    r.n++;
    r.name = x.o;
    r.last = x.t;
    if (x.r === "w") r.w++;
    else if (x.r === "l") r.l++;
    else r.d++;
    if (timed(x) && (!r.best || x.ms < r.best)) r.best = x.ms;
  }
  return [...map.values()].sort((a, b) => b.last - a.last);
}

/**
 * Rounds grouped into sittings: the same opponent with no break longer than `gap`. Newest first.
 * Rows: { key, name, kind, sizes, n, w, l, d, first, last }
 */
export function sittings(rows, gap = 20 * 60000) {
  const out = [];
  let cur = null;
  for (const x of rows) {
    const key = x.k + ":" + (x.id || x.o);
    const at = Number(x.t) || 0;
    if (!cur || cur.key !== key || at - cur.last > gap) {
      cur = { key, name: x.o, kind: x.k, sizes: [], n: 0, w: 0, l: 0, d: 0, first: at, last: at };
      out.push(cur);
    }
    cur.n++;
    cur.name = x.o;
    cur.last = at;
    if (x.r === "w") cur.w++;
    else if (x.r === "l") cur.l++;
    else cur.d++;
    if (!cur.sizes.includes(x.N)) cur.sizes.push(x.N);
  }
  for (const s of out) s.sizes.sort((a, b) => a - b);
  return out.reverse();
}

const MODE_OF = { g: "grief", o: "opt", f: "fog", p: "power", l: "ladder", y: "relay", b: "blitz", s: "sab" };
export const modeOf = (row) => MODE_OF[row.md] || "race";

/** Optimal rounds: how close to the shortest solution, on the rounds where it was known. */
export function optTally(rows) {
  const out = { n: 0, known: 0, over: 0, perfect: 0, best: null };
  for (const x of rows) {
    if (x.md !== "o") continue;
    out.n++;
    if (!(x.m > 0) || !(x.op > 0)) continue;
    out.known++;
    const over = x.m - x.op;
    out.over += over;
    if (over <= 0) out.perfect++;
    if (out.best == null || over < out.best) out.best = over;
  }
  out.mean = out.known ? out.over / out.known : 0;
  return out;
}
