// Engine opponents for 1v1. Each one is the app's own solver played back at a set pace,
// so it is always there to race, on any board size, with no connection at all.
import { run as engineRun } from "./engine-client.js";

const E = window.FifteenEngine;

// tps is turns per second on a tile by tile solution (about 82 moves on a 4x4).
// The top two play the shortest solution the solver can find in the countdown instead.
export const BOTS = [
  { id: "moth", name: "Moth", elo: 400, tps: 1.6 },
  { id: "wick", name: "Wick", elo: 600, tps: 2.4 },
  { id: "candle", name: "Candle", elo: 800, tps: 3.4 },
  { id: "lantern", name: "Lantern", elo: 1000, tps: 4.8 },
  { id: "hearth", name: "Hearth", elo: 1200, tps: 6.5 },
  { id: "kiln", name: "Kiln", elo: 1400, tps: 8.5 },
  { id: "forge", name: "Forge", elo: 1600, tps: 11 },
  { id: "furnace", name: "Furnace", elo: 1800, tps: 14 },
  { id: "comet", name: "Comet", elo: 2000, tps: 18 },
  { id: "nova", name: "Nova", elo: 2200, tps: 20, best: true },
  { id: "engine", name: "Full engine", elo: 2500, tps: 30, best: true },
];

// rough length of the line each kind of engine plays, for the "about 12 s" column
const TYPICAL = {
  3: { staged: 22, best: 22 },
  4: { staged: 82, best: 53 },
  5: { staged: 186, best: 150 },
  6: { staged: 346, best: 312 },
  7: { staged: 589, best: 556 },
  8: { staged: 910, best: 876 },
  9: { staged: 1326, best: 1292 },
  10: { staged: 1781, best: 1748 },
};
// a 3x3 line is already the shortest there is, so the engines take it a little slower per move
const SIZE_PACE = { 3: 0.62, 4: 1, 5: 1 };
// from here up the tile by tile solver is too slow to run on the page itself
const WORKER_FROM = 8;

export function botById(id) {
  return BOTS.find((b) => b.id === id) || null;
}

export function nearestBot(elo) {
  let pick = BOTS[0];
  for (const b of BOTS) if (Math.abs(b.elo - elo) < Math.abs(pick.elo - elo)) pick = b;
  return pick;
}

export function typicalMs(bot, N) {
  const t = TYPICAL[N] || TYPICAL[4];
  return ((bot.best ? t.best : t.staged) / (bot.tps * (SIZE_PACE[N] || 1))) * 1000;
}

function staged(board, N) {
  return E.solveStaged(board.slice(), N, { useOptimalCore: false, timeLimit: 0 }).moves;
}

async function line(bot, board, N, budget) {
  if (N >= WORKER_FROM) {
    // a big board is worked out off the page, so the countdown never stutters
    try {
      const res = await engineRun("solve", { board: board.slice(), N, coreTimeLimit: bot.best ? 600 : 0 }, { lane: "versus", replace: true });
      if (res && Array.isArray(res.moves) && res.moves.length) return res.moves;
    } catch (e) {
      /* fall through to solving it here */
    }
    return staged(board, N);
  }
  if (!bot.best || N === 3) return N === 3 ? E.solve3(board.slice()) : staged(board, N);
  // the shortest line the solver finds before the countdown ends, or the tile by tile one
  try {
    const res = await Promise.race([
      engineRun("solve", { board: board.slice(), N, timeLimit: Math.max(300, budget - 500), coreTimeLimit: 600 }, { lane: "versus", replace: true }),
      new Promise((resolve) => setTimeout(() => resolve(null), Math.max(400, budget - 150))),
    ]);
    if (res && Array.isArray(res.moves) && res.moves.length) return res.moves;
  } catch (e) {
    /* fall through to the tile by tile line */
  }
  return staged(board, N);
}

/**
 * The engine's whole race, decided before the board shows: which moves, and when each one lands.
 * Returns { moves, at, ms }: at[i] is the time in ms from "go" that move i is made, ms is the finish time.
 */
export async function planRace(bot, board, N, budget = 2500, rnd = Math.random) {
  const moves = await line(bot, board, N, budget);
  const n = moves.length;
  const day = 0.9 + rnd() * 0.24; // every race is a little faster or slower
  const total = (n / (bot.tps * (SIZE_PACE[N] || 1) * day)) * 1000;
  // uneven hands: most moves close to the beat, a look at the board now and then
  const w = new Array(n);
  let sum = 0;
  let nextLook = 5 + Math.floor(rnd() * 8);
  for (let i = 0; i < n; i++) {
    let x = 0.6 + rnd() * 0.8;
    if (i === nextLook) {
      x += 1.2 + rnd() * 1.6;
      nextLook += 7 + Math.floor(rnd() * 10);
    }
    w[i] = x;
    sum += x;
  }
  const at = new Array(n);
  let t = 0;
  for (let i = 0; i < n; i++) {
    t += (w[i] / sum) * total;
    at[i] = t;
  }
  const ms = Math.max(1, Math.round(n ? at[n - 1] : 1));
  if (n) at[n - 1] = ms;
  return { moves, at, ms };
}

/**
 * Plays a plan back against the clock. step(elapsed) moves the board on to that moment.
 * Grief can hold the engine up (delay) or knock its board about (shove), so the finish time is the run's own.
 */
export class BotRun {
  constructor(plan, board, N) {
    this.moves = plan.moves.slice();
    this.at = plan.at.slice();
    this.N = N;
    this.board = board.slice();
    this.i = 0;
    this.made = 0; // moves the engine itself has played, the number shown under its board
    this.ms = plan.ms;
    const n = this.moves.length;
    this.beat = n ? plan.ms / n : 100; // its usual time per move
  }
  step(elapsed) {
    let moved = false;
    while (this.i < this.moves.length && this.at[this.i] <= elapsed) {
      E.applyMove(this.board, this.N, this.moves[this.i]);
      this.i++;
      this.made++;
      moved = true;
    }
    return { moved, moves: this.made, done: this.i >= this.moves.length };
  }
  /** The whole run is played this many times slower: an engine feeling its way through fog. */
  slow(f) {
    this.at = this.at.map((t) => t * f);
    this.beat *= f;
    this.ms = this.at.length ? Math.max(1, Math.round(this.at[this.at.length - 1])) : this.ms;
  }
  /** Everything still to come happens this much later. */
  delay(ms, elapsed) {
    for (let j = this.i; j < this.at.length; j++) this.at[j] = Math.max(this.at[j], elapsed) + ms;
    this.ms = this.at.length ? Math.round(this.at[this.at.length - 1]) : this.ms;
  }
  /** Its tiles are knocked out of line now, and it spends its own time putting them back. */
  shove(dirs, elapsed) {
    for (const d of dirs) E.applyMove(this.board, this.N, d);
    const back = dirs
      .slice()
      .reverse()
      .map((d) => E.INV[d]);
    const times = back.map((_, k) => elapsed + this.beat * (k + 1.5));
    const pushed = this.beat * (back.length + 1.5);
    for (let j = this.i; j < this.at.length; j++) this.at[j] = Math.max(this.at[j], elapsed) + pushed;
    this.moves.splice(this.i, 0, ...back);
    this.at.splice(this.i, 0, ...times);
    this.ms = Math.round(this.at[this.at.length - 1]);
  }
  /** The tile the engine means to slide next, 0 when it is done. */
  nextTile() {
    if (this.i >= this.moves.length) return 0;
    const n = E.neighbor(this.board.indexOf(0), this.moves[this.i], this.N);
    return n >= 0 ? this.board[n] : 0;
  }
}

/**
 * An engine's optimal round, decided up front: the lengths it reports as it "finds" shorter lines, and when.
 * floor is the shortest known length for the scramble (see versus-modes botLength).
 * Returns { steps: [{ at, len }], lockAt }: at and lockAt are ms from "go".
 */
export function planOptimal(bot, final, limitMs, rnd = Math.random) {
  const skill = Math.max(0, Math.min(1, (bot.elo - 400) / 2100));
  // stronger engines get there sooner; all of them are done well inside the limit
  const span = limitMs * (0.75 - 0.4 * skill) * (0.85 + rnd() * 0.3);
  const tries = bot.best ? 1 : 2 + Math.floor(rnd() * 2);
  const steps = [];
  for (let k = 0; k < tries; k++) {
    const left = tries - 1 - k;
    steps.push({ at: Math.round((span * (k + 1)) / tries), len: final + left * (2 + 2 * Math.floor(rnd() * 3)) });
  }
  return { steps, lockAt: Math.round(Math.min(limitMs - 400, span + 1500 + rnd() * 2500)) };
}

/** A climb for the engine: one plan for each board, worked out before the first one shows. */
export async function planLadder(bot, seeds, sizes, budget = 2500, rnd = Math.random) {
  const plans = [];
  for (let i = 0; i < sizes.length; i++) plans.push(await planRace(bot, E.scrambleFromSeed(seeds[i], sizes[i]), sizes[i], budget / sizes.length, rnd));
  return plans;
}

/**
 * Plays a climb back against one clock: each board's run in turn, with a breath between them.
 * It answers like a BotRun, plus `stage` (which board it is on) and `N` (that board's size).
 */
export class LadderRun {
  constructor(plans, boards, sizes, gap = 350) {
    this.runs = plans.map((p, i) => new BotRun(p, boards[i], sizes[i]));
    this.sizes = sizes.slice();
    this.gap = gap;
    this.stage = 0;
    this.base = 0; // when the board in hand was started, ms from "go"
    this.before = 0; // moves made on the boards already finished
  }
  get board() {
    return this.runs[this.stage].board;
  }
  get N() {
    return this.sizes[this.stage];
  }
  get ms() {
    let t = this.base;
    for (let i = this.stage; i < this.runs.length; i++) t += this.runs[i].ms + (i > this.stage ? this.gap : 0);
    return Math.max(1, Math.round(t));
  }
  step(elapsed) {
    let moved = false;
    for (;;) {
      const run = this.runs[this.stage];
      const s = run.step(elapsed - this.base);
      moved = moved || s.moved;
      const last = this.stage === this.runs.length - 1;
      if (s.done && last) return { moved, moves: this.before + run.made, done: true, stage: this.stage };
      if (!s.done || elapsed < this.base + run.ms + this.gap) break;
      this.base += run.ms + this.gap;
      this.before += run.made;
      this.stage++;
      moved = true;
    }
    return { moved, moves: this.before + this.runs[this.stage].made, done: false, stage: this.stage };
  }
  delay(ms, elapsed) {
    this.runs[this.stage].delay(ms, elapsed - this.base);
  }
}

/* ---------- a relay partner ---------- */

/** The moves a partner engine would play from here, to take its share of. */
export function mateLine(bot, board, N) {
  return line(bot, board, N, 900);
}
/** How long a partner takes over each move, in ms. */
export function mateBeat(bot, N) {
  return 1000 / (bot.tps * (SIZE_PACE[N] || 1));
}
