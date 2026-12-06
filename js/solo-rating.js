// A rating for solving alone, on the same scale as the 1v1 ratings.
// Every clean solve gets a rating of its own: the rating of the engine that would have tied it on that board.
// The solo rating then moves toward that number, a little with each solve, the way a 1v1 rating moves after a round.
// Nothing is stored: it is worked out from the solves themselves, so deleting one or syncing more just changes the sum.
import { BOTS, typicalMs, typicalBest } from "./versus-bots.js";

export const SOLO_SIZES = [3, 4, 5, 6, 7, 8, 9, 10];
export const SOLO_FLOOR = 100;
export const SOLO_CEIL = 3000;
const K_NEW = 40; // the most one solve can move it while there are few of them
const K = 16; // and after that
const NEW = 20;

/**
 * The rating of one solve: which engine it would have tied, read off the engines' own times for that board.
 * Where the scramble's shortest answer is known (3x3 and 4x4), the time is first put on the footing of an
 * ordinary scramble, so a lucky short one is not worth more than it should be. That can move it by a third at most.
 */
export function solvePerf(N, ms, optimal = null) {
  if (!SOLO_SIZES.includes(N) || !(ms > 0) || !Number.isFinite(ms)) return null;
  if (optimal > 0 && Number.isFinite(optimal)) ms *= Math.max(0.75, Math.min(1.5, typicalBest(N) / optimal));
  const x = Math.log(ms);
  // slowest engine first; between two engines the rating runs straight along the log of the time
  const pts = BOTS.map((b) => ({ x: Math.log(typicalMs(b, N)), y: b.elo }));
  let i = 0;
  while (i < pts.length - 2 && x < pts[i + 1].x) i++;
  const a = pts[i];
  const b = pts[i + 1];
  const y = a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
  return Math.round(Math.max(SOLO_FLOOR, Math.min(SOLO_CEIL, y)));
}

/** Does this solve count? Clean, timed, by hand, on a board the engines have a time for. */
export function soloRated(s) {
  return !!s && !s.assisted && !s.modded && !s.coached && !s.practice && s.mode !== "custom" && s.duration >= 200 && s.moveCount > 0 && SOLO_SIZES.includes(s.N);
}

/** One step: where a rating goes after a solve rated `perf`, given how many solves came before it. */
export function soloStep(rating, n, perf) {
  if (rating == null || n <= 0) return perf; // the first solve sets it
  const k = n < NEW ? K_NEW : K;
  const s = 1 / (1 + 10 ** ((rating - perf) / 400)); // how often a player at `perf` beats one at `rating`
  return Math.max(SOLO_FLOOR, Math.min(SOLO_CEIL, rating + k * 2 * (s - 0.5)));
}

/**
 * The whole history, oldest solve first.
 * Returns { rating, peak, n, rows, byId }: rating and peak are whole numbers (null with no solves),
 * rows[i] = { id, date, N, ms, perf, before, after, delta } and byId finds a row by its solve.
 */
export function soloHistory(solves) {
  const list = (solves || []).filter(soloRated).sort((a, b) => a.date - b.date);
  const rows = [];
  const byId = new Map();
  let rating = null;
  let peak = null;
  for (const s of list) {
    const perf = solvePerf(s.N, s.duration, s.optimal);
    if (perf == null) continue;
    const before = rating;
    rating = soloStep(rating, rows.length, perf);
    if (peak == null || rating > peak) peak = rating;
    const row = { id: s.id, date: s.date, N: s.N, ms: s.duration, perf, before: before == null ? null : Math.round(before), after: Math.round(rating), delta: before == null ? null : Math.round(rating) - Math.round(before) };
    rows.push(row);
    byId.set(s.id, row);
  }
  return { rating: rating == null ? null : Math.round(rating), peak: peak == null ? null : Math.round(peak), n: rows.length, rows, byId };
}

/** "+6", "-12", "+0": how a rating moved. */
export function signed(n) {
  return (n > 0 ? "+" : n < 0 ? "-" : "+") + Math.abs(n);
}
