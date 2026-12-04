// The rules of the three kinds of 1v1 round, kept apart from the page so they can be tested on their own.
//   race  : first to solve the scramble
//   grief : a race where each player earns charges and spends them on getting in the other's way
//   opt   : no race at all. Fewest moves inside the time limit, measured against the true shortest solution
const E = (typeof window !== "undefined" ? window : globalThis).FifteenEngine;

export const MODE_NAMES = { race: "Race", grief: "Grief", opt: "Optimal", fog: "Fog", power: "Power-ups", ladder: "Ladder", blitz: "Blitz", sab: "Sabotage", relay: "Relay" };
export const MODE_NOTES = {
  race: "Same scramble, fastest solve takes the round.",
  grief: "A race with sabotage. You earn a charge every few seconds: spend it to freeze, ink, nail or shove the other board.",
  opt: "No speed needed. Find the shortest solution you can before the time runs out. Undo and reset are free, fewest moves wins. On a tie, whoever locked in first.",
  fog: "A race in the dark. Only the tiles beside the gap show their numbers, so use the inspection to memorise what you can.",
  power: "A race where some tiles carry a bonus. Slide one home to set it off: freeze, ink, nail or shove the other board, or a shield for your own.",
  ladder: "One clock, a climb of boards: solve the smallest, then the next size up, and on to the top, back to back. First to finish the climb takes the round.",
  blitz: "One clock, board after board. Solve one and the next is dealt at once. Whoever has solved the most when the time runs out takes the round.",
  sab: "First you each scramble a board by hand, against a short clock. Then the boards change hands, and you race on the one that was made for you.",
};

/* ---------- grief ---------- */

// ms is how long it lasted up to 5.11, whatever the board: a friend still on one of those is played by these
// numbers. Since 5.12 a hit is sized by griefMs below. key is the keyboard key that fires it.
export const GRIEFS = [
  { id: "freeze", name: "Freeze", key: "z", ms: 1600, note: "Their board locks solid" },
  { id: "ink", name: "Ink", key: "x", ms: 4000, note: "Ink floods their numbers" },
  { id: "nail", name: "Nail", key: "c", ms: 5000, note: "Pins one tile in place. Click a tile on their board to choose it" },
  { id: "shove", name: "Shove", key: "v", ms: 0, note: "Knocks a few of their tiles out of line" },
];
export const griefById = (id) => GRIEFS.find((g) => g.id === id) || null;

/**
 * What one hit is worth, in ms of the other side's time. It grows with the board, so a charge takes about the
 * same bite out of a round whether the round lasts ten seconds or five minutes, and all four kinds are sized
 * to cost this much to someone solving at an ordinary pace.
 */
export const griefWorth = (N) => 600 * (Math.max(3, Math.min(10, N | 0)) - 1);
// how much of its time each kind really costs. A freeze costs all of it. Under ink a player keeps going from
// memory (well, on a 3x3). A nail leaves the rest of the board free, which is nearly nothing on a 3x3 and
// most of the board on a big one.
const inkBite = (N) => (N <= 3 ? 0.48 : 0.62);
const nailBite = (N) => (N <= 3 ? 0.8 : N <= 5 ? 0.5 : 0.4);
const SHOVE_THINK = (N) => 400 + 100 * (Math.max(3, Math.min(10, N | 0)) - 3); // finding your place again
const TYPICAL_TPS = 5;
const round100 = (ms) => Math.round(ms / 100) * 100;

/** How long a hit lasts on an N by N board. `even` false gives the flat numbers of 5.11 and before. */
export function griefMs(id, N, even = true) {
  const g = griefById(id);
  if (!g) return 0;
  if (!even) return g.ms;
  const w = griefWorth(N);
  if (id === "freeze") return w;
  if (id === "ink") return round100(w / inkBite(N));
  if (id === "nail") return round100(w / nailBite(N));
  return 0; // a shove is over at once
}

/** What a hit costs a player moving at `tps`, in ms. The sizes above and the shove below are fitted to this. */
export function griefCost(id, N, tps = TYPICAL_TPS, even = true) {
  if (id === "freeze") return griefMs(id, N, even);
  if (id === "ink") return griefMs(id, N, even) * inkBite(N);
  if (id === "nail") return griefMs(id, N, even) * nailBite(N);
  if (id === "shove") return (shoveCount(N, even) / tps) * 1000 + SHOVE_THINK(N);
  return 0;
}

/** How long nothing else lands after a hit: while it lasts (a shove counts as its worth), and a moment more. */
export const griefLock = (id, N, even = true) => (even && id === "shove" ? griefWorth(N) : griefMs(id, N, even)) + IMMUNE_MS;
export const MAX_CHARGES = 3;
export const IMMUNE_MS = 1200; // after a hit wears off, nothing lands for this long
const CHARGE_S = [0, 0, 0, 3, 5, 8, 12, 16, 21, 27, 33]; // seconds per charge by board size, at the normal pace
const PACE = { slow: 1.6, normal: 1, fast: 0.6 };

/** Milliseconds between charges. */
export function chargeEvery(N, pace) {
  return Math.round((CHARGE_S[N] || 33) * 1000 * (PACE[pace] || 1));
}

/** One player's charges. They arrive on the clock, the first after half an interval, and the clock stops while full. */
export class Charger {
  constructor(every, start) {
    this.every = every;
    this.n = 0;
    this.nextAt = start + every / 2;
  }
  /** Bank whatever has arrived by `now`. Returns how many were gained. */
  tick(now) {
    let gained = 0;
    while (this.n < MAX_CHARGES && now >= this.nextAt) {
      this.n++;
      gained++;
      this.nextAt += this.every;
    }
    if (this.n >= MAX_CHARGES) this.nextAt = Infinity;
    return gained;
  }
  spend(now) {
    if (this.n < 1) return false;
    if (this.n >= MAX_CHARGES) this.nextAt = now + this.every;
    this.n--;
    return true;
  }
  /** A shot that did not land comes back. */
  refund() {
    if (this.n >= MAX_CHARGES) return;
    this.n++;
    if (this.n >= MAX_CHARGES) this.nextAt = Infinity;
  }
  /** How far along the next charge is, 0 to 1. */
  progress(now) {
    if (this.n >= MAX_CHARGES) return 1;
    return Math.max(0, Math.min(1, 1 - (this.nextAt - now) / this.every));
  }
}

/**
 * The most charges anyone can have earned `elapsed` ms into a round. The clock stops while a hand is full,
 * so the true count is never over this: a grief past it did not come from an honest game.
 */
export function maxEarned(every, elapsed) {
  if (!(every > 0) || !(elapsed >= every / 2)) return 0;
  return 1 + Math.floor((elapsed - every / 2) / every);
}

/** The longest a shortest solution can be: 31 on 3x3, 80 on 4x4. */
export const LONGEST = { 3: 31, 4: 80 };

/**
 * Is a shortest length the other side reports believable? It can never be under my own lower bound,
 * over a solution I already hold, or of the wrong parity (every solution of one scramble shares it).
 */
export function plausibleOptimal(d, N, floor, best) {
  if (!Number.isInteger(d) || d < 1 || d > (LONGEST[N] || 0)) return false;
  if (d < floor || (d - floor) % 2 !== 0) return false;
  return best == null || d <= best;
}

/**
 * The moves a shove makes: a short random walk of the gap that never steps straight back and never
 * leaves the board solved. Returns the directions (the way the gap travels).
 */
export function shoveMoves(board, N, count, rnd = Math.random) {
  const b = board.slice();
  const out = [];
  let prev = -1;
  for (let i = 0; i < count; i++) {
    const blank = b.indexOf(0);
    const dirs = [0, 1, 2, 3].filter((d) => d !== E.INV[prev] && E.neighbor(blank, d, N) >= 0);
    if (!dirs.length) break;
    let dir = dirs[Math.floor(rnd() * dirs.length)];
    E.applyMove(b, N, dir);
    if (E.isSolved(b) && dirs.length > 1) {
      // a shove is never a gift: take another way
      E.applyMove(b, N, E.INV[dir]);
      dir = dirs.find((d) => d !== dir);
      E.applyMove(b, N, dir);
    }
    out.push(dir);
    prev = dir;
  }
  if (E.isSolved(b) && out.length) out.pop();
  return out;
}
/** How many moves a shove makes: enough that putting them back costs what any other hit costs. */
export const shoveCount = (N, even = true) => (even ? Math.max(4, Math.round(2.5 * Math.max(3, Math.min(10, N | 0)) - 3.5)) : Math.min(8, N + 1));

/** The tile a nail lands on when none was picked: one beside the gap, out of place if there is one. */
export function nailTarget(board, N, rnd = Math.random) {
  const blank = board.indexOf(0);
  const near = [0, 1, 2, 3].map((d) => E.neighbor(blank, d, N)).filter((c) => c >= 0);
  const away = near.filter((c) => board[c] !== c + 1);
  const pool = away.length ? away : near;
  return board[pool[Math.floor(rnd() * pool.length)]];
}

/* ---------- calling a round ---------- */

/**
 * Who took the round, from the host's side. a is the host, b the guest:
 * { status: "solving"|"done"|"dnf", ms, moves, passed }.
 * Returns "host", "guest", "draw", or null while it is still open.
 */
export function callRound(mode, a, b) {
  if (mode === "blitz") {
    // giving up hands it over at once. otherwise nobody is called until both clocks have stopped
    if (a.status === "dnf" && b.status === "dnf") return "draw";
    if (a.status === "dnf") return "guest";
    if (b.status === "dnf") return "host";
    if (a.status === "solving" || b.status === "solving") return null;
    const ac = a.count | 0;
    const bc = b.count | 0;
    if (ac !== bc) return ac > bc ? "host" : "guest";
    // the same number of boards: whoever was further into the next one
    const af = a.frac | 0;
    const bf = b.frac | 0;
    return af > bf ? "host" : bf > af ? "guest" : "draw";
  }
  if (mode === "opt") {
    // nobody is called until both have stopped: the clock ran out or they locked in
    if (a.status === "solving" || b.status === "solving") return null;
    if (a.status === "done" && b.status === "done") {
      if (a.moves !== b.moves) return a.moves < b.moves ? "host" : "guest";
      // the same length: whoever locked in first (see optStamp for what ms holds)
      return a.ms < b.ms ? "host" : b.ms < a.ms ? "guest" : "draw";
    }
    if (a.status === "done") return "host";
    if (b.status === "done") return "guest";
    return "draw";
  }
  if (a.status === "done" && b.status === "done") return a.ms < b.ms ? "host" : b.ms < a.ms ? "guest" : "draw";
  if (a.status === "dnf" && b.status === "dnf") return "draw";
  // out of time is not a give up: the other side still has to finish to take the round, on a clock of its own
  if (a.status === "dnf" && a.capped && b.status === "solving") return null;
  if (b.status === "dnf" && b.capped && a.status === "solving") return null;
  if (a.status === "dnf") return "guest";
  if (b.status === "dnf") return "host";
  if (a.status === "done" && b.passed) return "host";
  if (b.status === "done" && a.passed) return "guest";
  return null;
}

/* ---------- optimal ---------- */

/**
 * The time an optimal answer stands at, which settles two answers of the same length. Locking in is the decision,
 * so it is the moment of the lock, not the moment the solution was found. An answer the clock took in, with no
 * lock, comes after every locked one, and two of those stand in the order they were found.
 */
export function optStamp(locked, lockMs, foundMs, limitMs) {
  const at = (v) => Math.max(1, Math.round(v) || 0);
  return locked ? Math.min(at(lockMs), limitMs) : limitMs + at(foundMs);
}

/**
 * The stamp the other side's optimal answer gets on this side. A peer that says whether it locked in (lk 1 or 0)
 * is believed to within two seconds of when its answer got here. One that does not say is on a version from
 * before the lock decided a tie, where the time it sends may be when it found the answer: its lock is timed by
 * when the answer arrived, and nothing else. arrivedMs and foundMs are on this side's clock, from "go".
 */
export function optStampSeen(lk, saidMs, arrivedMs, foundMs, limitMs) {
  const at = (v) => Math.max(1, Math.round(v) || 0);
  const late = limitMs + Math.min(at(foundMs), limitMs);
  if (lk === 0) return late;
  const here = at(arrivedMs);
  const v = lk === 1 ? Math.min(Math.max(at(saidMs), here - 2000), here) : here;
  return v <= limitMs ? v : late;
}

/** Is a new solution better than the best so far? Shorter wins; the first of two equals stands. */
export const betterAttempt = (len, best) => best == null || len < best;

/** How an optimal result reads: "58 moves, 6 over". */
export function overWords(len, optimal, exact) {
  if (!(len > 0)) return "no solution";
  if (!(optimal > 0)) return `${len} moves`;
  const over = len - optimal;
  if (!exact) return `${len} moves`;
  return over <= 0 ? `${len} moves, optimal` : `${len} moves, ${over} over`;
}

/**
 * The length an engine hands in for an optimal round. Every solution of one scramble has the same parity,
 * so it is the shortest length plus an even number that shrinks as the engine gets stronger.
 * floor: the shortest known length (exact, or the best lower bound when the search ran out of time).
 */
export function botLength(bot, N, floor, exact, rnd = Math.random) {
  const skill = Math.max(0, Math.min(1, (bot.elo - 400) / 2100));
  const room = N === 3 ? 10 : 34; // how far over the weakest engine lands
  let extra = Math.round((room * (1 - skill) * (0.8 + rnd() * 0.4)) / 2) * 2;
  if (bot.best && rnd() < 0.7) extra = 0;
  if (!exact) extra += 2; // without the true shortest in hand, stay clear of claiming under it
  return floor + extra;
}

/** About how long a solution an engine hands in on a board, for the ladder. */
export function botTypical(bot, N) {
  const skill = Math.max(0, Math.min(1, (bot.elo - 400) / 2100));
  const shortest = N === 3 ? 22 : 53;
  return shortest + (bot.best ? 0 : Math.round(((N === 3 ? 10 : 34) * (1 - skill)) / 2) * 2);
}

/** Tiles sitting in their own cell, for the race line. */
export function homeCount(board) {
  let n = 0;
  for (let i = 0; i < board.length; i++) if (board[i] && board[i] === i + 1) n++;
  return n;
}

/* ---------- fog ---------- */

/** The tiles whose numbers show in fog: the ones beside the gap. */
export function nearGap(board, N) {
  const blank = board.indexOf(0);
  const out = [];
  for (let d = 0; d < 4; d++) {
    const n = E.neighbor(blank, d, N);
    if (n >= 0) out.push(board[n]);
  }
  return out;
}

/* ---------- power-ups ---------- */

// what a marked tile can carry. The first four land on the other board (they are the griefs); a shield stays home.
export const POWERS = ["freeze", "ink", "nail", "shove", "shield"];
export const POWER_NAMES = { freeze: "Freeze", ink: "Ink", nail: "Nail", shove: "Shove", shield: "Shield" };
export const powerCount = (N) => Math.min(6, N - 1);

function shuffled(list, rnd) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Which tiles carry a bonus this round, and which one. Worked out from the seed alone, so both boards
 * mark the same tiles. Only tiles that start away from home are picked: each one has to be earned.
 * Returns [{ tile, kind, dist }], dist being how many moves of its own the tile is from home at the start.
 *
 * Since 5.12 the marks are dealt evenly through the solve: the rows that come home first are cut into as many
 * stretches as there are bonuses, and one tile is marked in each. The last two rows come home together at the
 * very end, when a bonus is no use to anyone, so they are only marked when nothing else is out of place.
 * `even` false is the deal of 5.10 and 5.11 (any tiles at all), for a friend who still works it out that way.
 */
export function powerTiles(seed, board, N, even = true) {
  const rnd = E.rngFromSeed(seed + "pw");
  const away = [];
  for (let cell = 0; cell < board.length; cell++) if (board[cell] && board[cell] !== cell + 1) away.push(board[cell]);
  away.sort((a, b) => a - b);
  const kinds = shuffled(POWERS, rnd);
  const dist = (tile) => {
    const at = board.indexOf(tile);
    const home = tile - 1;
    return Math.abs(Math.floor(at / N) - Math.floor(home / N)) + Math.abs((at % N) - (home % N));
  };
  const count = powerCount(N);
  let picked;
  if (!even) picked = shuffled(away, rnd).slice(0, count);
  else {
    const early = away.filter((t) => t <= N * (N - 2));
    const late = shuffled(away.filter((t) => t > N * (N - 2)), rnd);
    // too few out of place up top: the bottom rows make up the number
    const pool = early.length >= count ? early : early.concat(late.slice(0, count - early.length)).sort((a, b) => a - b);
    const n = Math.min(count, pool.length);
    picked = [];
    for (let i = 0; i < n; i++) {
      const from = Math.floor((i * pool.length) / n);
      const to = Math.floor(((i + 1) * pool.length) / n);
      picked.push(pool[from + Math.floor(rnd() * (to - from))]);
    }
  }
  return picked.map((tile, i) => ({ tile, kind: kinds[i % kinds.length], dist: dist(tile) }));
}

/**
 * Can the other side have earned this bonus? Its last board shows the tile home, or, for a board that has
 * moved on since, it has at least made the moves the tile needed. Nobody earns one without moving.
 */
export function powerEarned(p, board, moves) {
  if (!p) return false;
  if (Array.isArray(board) && board[p.tile - 1] === p.tile) return true;
  return Number.isInteger(moves) && moves >= Math.max(1, p.dist | 0);
}

/** The marked tiles that have just come home and have not been collected yet. */
export function powersHome(tiles, board, taken) {
  return tiles.filter((p) => !taken.has(p.tile) && board[p.tile - 1] === p.tile);
}

/* ---------- ladder ---------- */

/** The boards of a climb, in order. */
export function ladderSizes(from, top) {
  const lo = Math.max(3, Math.min(10, from | 0));
  const out = [];
  for (let n = lo; n <= Math.max(lo, Math.min(10, top | 0)); n++) out.push(n);
  return out;
}

/** The scramble seed of one step of the climb: the first is the round's own. */
export const stageSeed = (seed, i) => (i ? `${seed}x${i}` : seed);

/** How far up the climb a player is, 0 to 1: whole boards done plus the share of the one in hand. */
export function ladderProgress(stage, board, stages) {
  if (!stages) return 0;
  const total = board ? board.length - 1 : 0;
  const part = total ? homeCount(board) / total : 0;
  return Math.max(0, Math.min(1, (stage + part) / stages));
}

/* ---------- the line ---------- */

/**
 * The numbered messages from the other side, handed on in the order they were sent. Each one is sent again until it
 * is confirmed, so a message can get here after the ones that followed it: those wait for it. Without this a hello
 * that went missing in the first instant of a connection, and came again a moment later, landed on top of the round
 * that had been started in between and wiped it for one side only.
 */
export class Inbox {
  constructor(room = 64) {
    this.next = 1; // the number that is acted on next
    this.held = new Map(); // later ones, waiting for it
    this.room = room;
  }
  /** Returns { ack, out }: whether to confirm this one to its sender, and the messages to act on now, in order. */
  take(q, msg) {
    if (!Number.isInteger(q) || q < 1) return { ack: false, out: [] };
    if (q < this.next || this.held.has(q)) return { ack: true, out: [] }; // a repeat of one already here
    if (q !== this.next) {
      // no room to hold it: it is not confirmed, so it will come again
      if (this.held.size >= this.room) return { ack: false, out: [] };
      this.held.set(q, msg);
      return { ack: true, out: [] };
    }
    const out = [msg];
    this.next++;
    while (this.held.has(this.next)) {
      out.push(this.held.get(this.next));
      this.held.delete(this.next);
      this.next++;
    }
    return { ack: true, out };
  }
}

/* ---------- blitz ---------- */

/** How much of the board in hand was done when the clock stopped, in thousandths. It settles a tie on boards. */
export function blitzFrac(board) {
  const total = board ? board.length - 1 : 0;
  return total > 0 ? Math.max(0, Math.min(999, Math.round((homeCount(board) / total) * 1000))) : 0;
}

/** The most boards anyone could get through in the time. A count over this did not come from an honest round. */
export function blitzMost(N, limitMs) {
  return Math.max(1, Math.floor(limitMs / (60 * N * N)));
}

/* ---------- sabotage ---------- */

/** After the scrambling stops, this long to look at the board you were handed before the race starts. */
export const SAB_GAP = 3000;

/** Seconds each player gets to scramble a board for the other. */
export function sabSecs(N) {
  return N <= 3 ? 8 : N === 4 ? 12 : N === 5 ? 16 : 20;
}

/**
 * The board a player races on: the one that was scrambled for them, as long as it is a board that can be solved
 * and is not solved already. Anything else (nothing arrived, nobody touched it) is the round's own random scramble.
 */
export function sabBoard(board, N, seed) {
  const ok = Array.isArray(board) && board.length === N * N && E.isSolvable(board, N) && !E.isSolved(board);
  return ok ? board.slice() : E.scrambleFromSeed(seed, N);
}

/** An engine's scramble: a walk of the gap from the solved board that never steps straight back. */
export function sabWalk(N, count, rnd = Math.random) {
  const b = E.solvedBoard(N);
  const out = [];
  let prev = -1;
  for (let i = 0; i < count; i++) {
    const blank = b.indexOf(0);
    const dirs = [0, 1, 2, 3].filter((x) => x !== E.INV[prev] && E.neighbor(blank, x, N) >= 0);
    const dir = dirs[Math.floor(rnd() * dirs.length)];
    E.applyMove(b, N, dir);
    out.push(dir);
    prev = dir;
  }
  return out;
}

/**
 * A loss may have to be sat through before anything else can be done: this long, in ms, for a lost round and for
 * a lost match. Whether it is comes down to a roll of the dice after every loss (since 5.12.2, at the user's
 * word: "1/2.5"): LOSS_ODDS is the chance that it lands.
 */
export const LOSS_HOLD = { round: 6000, match: 10000 };
export const LOSS_ODDS = 1 / 2.5;
/** The wait after a loss for the player with this name. The one called Joseph is let off. */
// the last line of the loss screen. it is picked by the round's number, so it changes from loss to loss
const TAUNTS = {
  any: [
    "Sit with it.",
    "The board was solvable.",
    "Nothing to press. Nowhere to go.",
    "They were faster. That is all of it.",
    "The clock is the only thing moving.",
    "No rematch until the bar runs out.",
    "It counts.",
    "Take your time. You have to.",
  ],
  gaveUp: ["You let go of it.", "Nobody took it from you."],
  blink: ["One move sooner would have done it.", "Close is still a loss."],
  streak: ["It is becoming a habit.", "Same again."],
  match: ["The whole match. Gone.", "Every round of it, for this."],
  capped: ["The clock did not wait."],
};
export function lossTaunt(n, kind) {
  const pool = (TAUNTS[kind] || []).concat(TAUNTS.any);
  return pool[Math.abs(Math.floor(Number(n)) || 0) % pool.length];
}

/**
 * How long this loss is sat through, 0 for not at all. `roll` is the dice, a number from 0 up to 1: the screen
 * comes when it is under LOSS_ODDS.
 */
export function lossHold(name, match, roll = Math.random()) {
  if (String(name == null ? "" : name).trim().toLowerCase() === "joseph") return 0;
  if (!(roll < LOSS_ODDS)) return 0;
  return match ? LOSS_HOLD.match : LOSS_HOLD.round;
}
