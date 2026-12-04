// Rules of the 1v1 rounds, checked without a browser: node --test test/
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const E = require("../web/engine/core.js");
globalThis.window = globalThis; // the page modules look for the engine on window
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };

const M = await import("../web/js/versus-modes.js");
const D = await import("../web/js/versus-data.js");
const B = await import("../web/js/versus-bots.js");
const L = await import("../web/js/look.js");
const { Game } = await import("../web/js/game.js");

const seeded = (seed) => E.rngFromSeed(seed);
const player = (status, ms = 0, moves = 0, passed = false) => ({ status, ms, moves, passed });

test("a race goes to the faster solve, and to whoever is left when one gives up", () => {
  assert.equal(M.callRound("race", player("done", 9000), player("done", 9500)), "host");
  assert.equal(M.callRound("race", player("done", 9500), player("done", 9000)), "guest");
  assert.equal(M.callRound("race", player("done", 9000), player("done", 9000)), "draw");
  assert.equal(M.callRound("race", player("dnf"), player("solving")), "guest");
  assert.equal(M.callRound("race", player("solving"), player("dnf")), "host");
  assert.equal(M.callRound("race", player("dnf"), player("dnf")), "draw");
  assert.equal(M.callRound("race", player("done", 9000), player("solving")), null, "the guest may still be ahead on the clock");
  assert.equal(M.callRound("race", player("done", 9000), player("solving", 0, 0, true)), "host");
  assert.equal(M.callRound("grief", player("solving", 0, 0, true), player("done", 7000)), "guest");
});

test("an optimal round is only called once both have stopped, and goes to the shorter solution", () => {
  assert.equal(M.callRound("opt", player("done", 20000, 58), player("solving")), null);
  assert.equal(M.callRound("opt", player("done", 20000, 58), player("done", 5000, 62)), "host");
  assert.equal(M.callRound("opt", player("done", 20000, 62), player("done", 5000, 58)), "guest");
  assert.equal(M.callRound("opt", player("done", 20000, 58), player("done", 5000, 58)), "guest", "same length: the earlier stamp");
  // the stamp is the lock, not the find: found at 5 s and locked at 40 s loses to found at 30 s and locked at 31 s
  const limit = 60000;
  const slowLock = M.optStamp(true, 40000, 5000, limit);
  const fastLock = M.optStamp(true, 31000, 30000, limit);
  assert.equal(M.callRound("opt", player("done", slowLock, 58), player("done", fastLock, 58)), "guest", "same length: first to lock in");
  assert.equal(M.callRound("opt", player("done", fastLock, 58), player("done", slowLock, 58)), "host");
  // a lock beats an answer the clock took, however early that one was found
  const noLock = M.optStamp(false, 0, 2000, limit);
  assert.ok(noLock > limit && M.optStamp(true, 59990, 59000, limit) < noLock);
  assert.equal(M.callRound("opt", player("done", noLock, 58), player("done", M.optStamp(true, 59990, 59000, limit), 58)), "guest");
  // neither locked: the order they were found in
  assert.equal(M.callRound("opt", player("done", M.optStamp(false, 0, 2000, limit), 58), player("done", M.optStamp(false, 0, 9000, limit), 58)), "host");
  assert.equal(M.optStamp(true, 0, 0, limit), 1, "never zero: a zero time reads as no answer");
  assert.equal(M.optStamp(true, 99999, 0, limit), limit);
  assert.equal(M.optStamp(false, 0, NaN, limit), limit + 1);
  // the other side's answer, as seen from here
  // an older version sends when it found the answer (5 s): that is ignored, the lock is when it got here (41 s)
  assert.equal(M.optStampSeen(undefined, 5000, 41000, 5000, limit), 41000);
  assert.equal(M.callRound("opt", player("done", M.optStamp(true, 40000, 30000, limit), 58), player("done", M.optStampSeen(undefined, 5000, 41000, 5000, limit), 58)), "host", "found first, locked second, on an old version: loses");
  assert.equal(M.callRound("opt", player("done", M.optStamp(true, 40000, 30000, limit), 58), player("done", M.optStampSeen(undefined, 35000, 39000, 35000, limit), 58)), "guest", "an old version that locks first still wins");
  // an old version the clock took: it arrives after the limit and stands behind every lock
  assert.equal(M.optStampSeen(undefined, 5000, limit + 180, 5000, limit), limit + 5000);
  // this version says whether it locked, and is believed to within two seconds of the arrival
  assert.equal(M.optStampSeen(1, 40000, 40150, 9000, limit), 40000);
  assert.equal(M.optStampSeen(1, 1, 40150, 9000, limit), 38150, "a lock claimed far earlier than it arrived is pulled up");
  assert.equal(M.optStampSeen(1, 50000, 40150, 9000, limit), 40150, "and never later than it arrived");
  assert.equal(M.optStampSeen(0, limit + 9000, limit + 200, 9000, limit), limit + 9000);
  assert.equal(M.optStampSeen(0, 12, 20000, 9000, limit), limit + 9000, "no lock is no lock, whatever time comes with it");
  assert.equal(M.optStampSeen(1, limit, limit + 90, 9000, limit), limit);
  assert.equal(M.callRound("opt", player("done", 5000, 58), player("done", 5000, 58)), "draw");
  assert.equal(M.callRound("opt", player("done", 20000, 90), player("dnf")), "host");
  assert.equal(M.callRound("opt", player("dnf"), player("dnf")), "draw");
});

test("charges arrive on the clock, stop at three, and start again when one is spent", () => {
  const c = new M.Charger(6000, 1000);
  assert.equal(c.tick(3999), 0);
  assert.equal(c.tick(4000), 1, "the first comes after half an interval");
  assert.equal(c.tick(9999), 0);
  assert.equal(c.tick(10000), 1);
  assert.equal(c.tick(100000), 1, "never more than three in hand");
  assert.equal(c.n, M.MAX_CHARGES);
  assert.equal(c.progress(100000), 1);
  assert.ok(c.spend(100000));
  assert.equal(c.n, 2);
  assert.equal(c.tick(105999), 0, "the clock restarted when the full hand was broken");
  assert.equal(c.tick(106000), 1);
  c.spend(106000);
  c.spend(106000);
  c.spend(106000);
  assert.equal(c.spend(106000), false, "nothing to spend");
  c.refund();
  assert.equal(c.n, 1);
  assert.ok(M.chargeEvery(4, "fast") < M.chargeEvery(4, "normal") && M.chargeEvery(4, "normal") < M.chargeEvery(4, "slow"));
  assert.ok(M.chargeEvery(8, "normal") > M.chargeEvery(4, "normal"));
});

test("a shove is a legal walk that never solves the board or steps straight back", () => {
  for (let i = 0; i < 300; i++) {
    const N = 3 + (i % 4);
    const rnd = seeded("shove" + i);
    // start one move from solved now and then: the case a shove must not finish for you
    const board = i % 5 === 0 ? E.applyMoves(E.solvedBoard(N), N, [0]) : E.scrambleFromSeed("s" + i, N);
    const dirs = M.shoveMoves(board, N, M.shoveCount(N), rnd);
    const b = board.slice();
    let prev = -1;
    for (const d of dirs) {
      assert.notEqual(d, E.INV[prev], "stepped straight back");
      assert.ok(E.applyMove(b, N, d), "illegal move");
      prev = d;
    }
    assert.ok(!E.isSolved(b), "a shove solved the board");
    assert.ok(E.isSolvable(b, N));
    assert.ok(dirs.length <= M.shoveCount(N));
  }
});

test("every hit costs about the same, and the same share of a round on every board", () => {
  const ids = M.GRIEFS.map((g) => g.id);
  for (let N = 3; N <= 10; N++) {
    const worth = M.griefWorth(N);
    for (const id of ids) {
      const cost = M.griefCost(id, N);
      assert.ok(Math.abs(cost - worth) <= worth * 0.12, `${id} on ${N}x${N} costs ${Math.round(cost)}, a hit is worth ${worth}`);
    }
    const costs = ids.map((id) => M.griefCost(id, N));
    assert.ok(Math.max(...costs) / Math.min(...costs) < 1.2, `${N}x${N}: ${costs.map(Math.round)}`);
    if (N > 3) {
      for (const id of ["freeze", "ink", "nail"]) assert.ok(M.griefMs(id, N) > M.griefMs(id, N - 1), `${id} lasts longer on a bigger board`);
      assert.ok(M.shoveCount(N) > M.shoveCount(N - 1));
    }
    for (const id of ids) {
      assert.ok(M.griefMs(id, N) <= 15000, "the sender shows a hit for at most fifteen seconds");
      assert.ok(M.griefLock(id, N) >= M.griefWorth(N) + M.IMMUNE_MS, "nothing lands again before a hit has run its course");
    }
    // a charge takes about the same bite out of every board: between a sixth and a half of the wait for the next
    const share = worth / M.chargeEvery(N, "normal");
    assert.ok(share > 0.15 && share < 0.5, `${N}x${N}: ${share}`);
  }
  // 5.11 and before: flat, and it was not even. Kept for a friend who is still on one
  assert.deepEqual(ids.map((id) => M.griefMs(id, 4, false)), [1600, 4000, 5000, 0]);
  assert.deepEqual([3, 4, 5, 8, 10].map((N) => M.shoveCount(N, false)), [4, 5, 6, 8, 8]);
  const old = ids.map((id) => M.griefCost(id, 4, 5, false));
  assert.ok(Math.max(...old) / Math.min(...old) > 1.5, "the old numbers were lopsided: " + old.map(Math.round));
  assert.equal(M.griefMs("nope", 4), 0);
});

test("a nail lands on a tile beside the gap", () => {
  for (let i = 0; i < 100; i++) {
    const N = 3 + (i % 3);
    const board = E.scrambleFromSeed("n" + i, N);
    const tile = M.nailTarget(board, N, seeded("nail" + i));
    const blank = board.indexOf(0);
    const cell = board.indexOf(tile);
    assert.ok(tile > 0);
    assert.equal(Math.abs(Math.floor(cell / N) - Math.floor(blank / N)) + Math.abs((cell % N) - (blank % N)), 1);
  }
});

test("an engine's optimal length has the right parity and is never under the shortest", () => {
  for (let i = 0; i < 40; i++) {
    const board = E.scrambleFromSeed("o" + i, 3);
    const shortest = E.distance3(board);
    for (const bot of B.BOTS) {
      const len = M.botLength(bot, 3, shortest, true, seeded(bot.id + i));
      assert.ok(len >= shortest);
      assert.equal((len - shortest) % 2, 0, "every solution of one scramble has the same parity");
    }
  }
  const top = B.BOTS[B.BOTS.length - 1];
  const low = B.BOTS[0];
  assert.ok(M.botTypical(top, 4) < M.botTypical(low, 4));
  // without the exact answer in hand an engine stays clear of the bound
  assert.ok(M.botLength(top, 4, 50, false, () => 0) >= 52);
});

test("an engine's optimal plan improves step by step and locks in before the time is up", () => {
  for (const bot of B.BOTS) {
    const plan = B.planOptimal(bot, 56, 60000, seeded("plan" + bot.id));
    assert.ok(plan.steps.length >= 1);
    assert.equal(plan.steps[plan.steps.length - 1].len, 56);
    for (let k = 1; k < plan.steps.length; k++) {
      assert.ok(plan.steps[k].at > plan.steps[k - 1].at);
      assert.ok(plan.steps[k].len < plan.steps[k - 1].len);
      assert.equal((plan.steps[k].len - 56) % 2, 0);
    }
    assert.ok(plan.lockAt < 60000 && plan.lockAt >= plan.steps[plan.steps.length - 1].at);
  }
});

test("an engine's run survives being held up and shoved, and still ends solved", async () => {
  for (const N of [3, 4, 5, 6]) {
    const board = E.scrambleFromSeed("run" + N, N);
    const plan = await B.planRace(B.BOTS[3], board, N, 500, seeded("race" + N));
    const run = new B.BotRun(plan, board, N);
    const first = run.ms;
    run.step(first * 0.3);
    run.delay(1600, first * 0.3);
    assert.equal(run.ms, first + 1600);
    assert.equal(run.step(first * 0.3 + 1500).moved, false, "it moved while frozen");
    const dirs = M.shoveMoves(run.board, N, M.shoveCount(N), seeded("sh" + N));
    const before = run.ms;
    run.shove(dirs, first * 0.3 + 1600);
    assert.ok(run.ms > before, "undoing a shove costs time");
    for (let k = 1; k < run.at.length; k++) assert.ok(run.at[k] >= run.at[k - 1], "moves out of order");
    const end = run.step(run.ms + 1);
    assert.ok(end.done);
    assert.ok(E.isSolved(run.board), "the engine did not finish solved");
    assert.ok(run.nextTile() === 0);
  }
});

test("room options: new ones are kept, bad ones are dropped, optimal sticks to boards with a known answer", () => {
  const base = D.cleanRoom(null);
  assert.equal(base.mode, "race");
  assert.equal(base.hs, 0);
  const r = D.cleanRoom({ N: 8, mode: "grief", to: 23, lead: 30, hs: 10, hsFor: "host", cap: 120, blind: true, pace: "fast", limit: 180 });
  assert.deepEqual([r.N, r.mode, r.to, r.lead, r.hs, r.hsFor, r.cap, r.blind, r.pace, r.limit], [8, "grief", 23, 30, 10, "host", 120, true, "fast", 180]);
  const bad = D.cleanRoom({ N: 11, mode: "chaos", to: 51, lead: 4, hs: 7, hsFor: "me", cap: 45, blind: "yes", pace: "warp", limit: 31 });
  assert.deepEqual(bad, base);
  assert.equal(D.cleanRoom({ to: 2.5 }).to, 0);
  assert.equal(D.cleanRoom({ mode: "opt", N: 7 }).N, 4);
  assert.equal(D.cleanRoom({ mode: "opt", N: 3 }).N, 3);
});

test("a friend on 5.8 is only ever offered what 5.8 can play", () => {
  const old = D.oldRoom(D.cleanRoom({ N: 9, mode: "grief", to: 10, lead: 30, hs: 5, cap: 60, blind: true }));
  assert.equal(old.mode, "race");
  assert.ok(D.SIZES_OLD.includes(old.N));
  assert.ok(D.TARGETS_OLD.includes(old.to));
  assert.ok(D.LEADS_V3.includes(old.lead));
  assert.deepEqual([old.hs, old.cap, old.blind], [0, 0, false]);
  assert.equal(D.oldRoom(D.cleanRoom({ to: 1 })).to, 2);
  assert.equal(D.oldRoom(D.cleanRoom({ to: 0 })).to, 0, "single rounds stay single rounds");
});

test("only a plain race on level terms is rated", () => {
  assert.ok(D.rateable(D.cleanRoom({})));
  assert.ok(D.rateable(D.cleanRoom({ cap: 60, N: 7 })));
  assert.ok(!D.rateable(D.cleanRoom({ mode: "grief" })));
  assert.ok(!D.rateable(D.cleanRoom({ mode: "opt" })));
  assert.ok(!D.rateable(D.cleanRoom({ hs: 5 })));
  assert.ok(!D.rateable(D.cleanRoom({ blind: true })));
});

test("the log: unrated kinds leave the ratings alone, and optimal rounds keep out of the time records", () => {
  const before = D.load().elo.engine;
  const out = D.recordRace({ kind: "engine", opp: "Moth", id: "moth", N: 4, result: "w", moves: 58, oppMoves: 64, optimal: 52, oppElo: 400, rated: false, mode: "opt" });
  assert.equal(out.delta, 0);
  assert.equal(D.load().elo.engine, before);
  D.recordRace({ kind: "engine", opp: "Moth", id: "moth", N: 4, result: "l", ms: 21000, oppMs: 15000, moves: 120, oppElo: 400, rated: false, mode: "grief" });
  D.recordRace({ kind: "engine", opp: "Moth", id: "moth", N: 4, result: "w", ms: 30000, oppMs: 31000, moves: 110, oppElo: 400, rated: false, mode: "race", held: 5 });
  D.recordRace({ kind: "engine", opp: "Moth", id: "moth", N: 4, result: "w", ms: 12000, oppMs: 15000, moves: 100, oppElo: 400, rated: true, mode: "race" });
  const rows = D.load().log;
  assert.deepEqual(rows.map((x) => D.modeOf(x)), ["opt", "grief", "race", "race"]);
  assert.equal(rows[3].md, undefined, "a plain race row is written the way 5.8 wrote it");
  const t = D.tally(rows);
  assert.equal(t.n, 4);
  assert.equal(t.best, 12000, "the head start round and the optimal round are not solve times");
  const o = D.optTally(rows);
  assert.deepEqual([o.n, o.known, o.best, o.mean], [1, 1, 6, 6]);
  assert.ok(D.load().elo.engine > before, "the rated race still counted");
});

test("running out of time does not hand the round to someone who has not finished either", () => {
  const out = (capped) => ({ status: "dnf", ms: 0, moves: 0, passed: false, capped });
  assert.equal(M.callRound("race", out(true), player("solving")), null, "the guest is still on its own clock");
  assert.equal(M.callRound("race", player("solving"), out(true)), null);
  assert.equal(M.callRound("race", out(true), out(true)), "draw", "nobody finished inside the limit");
  assert.equal(M.callRound("race", out(true), player("done", 41000)), "guest");
  assert.equal(M.callRound("grief", player("done", 41000), out(true)), "host");
  assert.equal(M.callRound("race", out(true), out(false)), "draw");
  assert.equal(M.callRound("race", out(false), player("solving")), "guest", "a give up still ends it at once");
});

test("the charge clock puts a ceiling on what anyone can have earned", () => {
  assert.equal(M.maxEarned(6000, 0), 0);
  assert.equal(M.maxEarned(6000, 2999), 0);
  assert.equal(M.maxEarned(6000, 3000), 1);
  assert.equal(M.maxEarned(6000, 8999), 1);
  assert.equal(M.maxEarned(6000, 9000), 2);
  assert.equal(M.maxEarned(0, 9000), 0);
  assert.equal(M.maxEarned(6000, NaN), 0);
  // an honest player who spends every charge the moment it arrives never beats the ceiling
  const c = new M.Charger(6000, 0);
  let spent = 0;
  for (let t = 0; t <= 120000; t += 250) {
    c.tick(t);
    while (c.spend(t)) spent++;
    assert.ok(spent <= M.maxEarned(6000, t));
  }
  assert.equal(spent, M.maxEarned(6000, 120000));
});

test("a refund never takes a hand over three", () => {
  const c = new M.Charger(6000, 0);
  c.tick(60000);
  assert.equal(c.n, 3);
  c.refund();
  assert.equal(c.n, 3);
  c.spend(60000);
  c.refund();
  assert.equal(c.n, 3);
  assert.equal(c.tick(999999), 0, "a full hand earns nothing more");
});

test("a shortest length from the other side has to be possible", () => {
  // my own bound says at least 40, and I already hold a solution of 52
  assert.ok(M.plausibleOptimal(46, 4, 40, 52));
  assert.ok(M.plausibleOptimal(52, 4, 40, 52));
  assert.ok(M.plausibleOptimal(40, 4, 40, null));
  assert.ok(!M.plausibleOptimal(1, 4, 40, 52), "under my lower bound");
  assert.ok(!M.plausibleOptimal(45, 4, 40, 52), "wrong parity");
  assert.ok(!M.plausibleOptimal(54, 4, 40, 52), "longer than a solution I already have");
  assert.ok(!M.plausibleOptimal(82, 4, 40, null), "no 4x4 scramble needs more than 80");
  assert.ok(!M.plausibleOptimal(2 ** 31, 4, 40, null));
  assert.ok(!M.plausibleOptimal("46", 4, 40, null));
  assert.ok(!M.plausibleOptimal(46.5, 4, 40, null));
  assert.ok(!M.plausibleOptimal(20, 5, 10, null), "optimal rounds are 3x3 and 4x4 only");
  for (let i = 0; i < 40; i++) {
    const board = E.scrambleFromSeed("p" + i, 3);
    assert.ok(M.plausibleOptimal(E.distance3(board), 3, E.heuristic(board, 3), null));
  }
});

/* ---------- 5.10: fog, power-ups, ladder, relay ---------- */

test("in fog only the tiles beside the gap show", () => {
  //  1 2 3
  //  4 _ 5
  //  6 7 8
  assert.deepEqual(M.nearGap([1, 2, 3, 4, 0, 5, 6, 7, 8], 3).sort(), [2, 4, 5, 7]);
  // a corner gap has two neighbours
  assert.deepEqual(M.nearGap(E.solvedBoard(4), 4).sort((a, b) => a - b), [12, 15]);
  for (let i = 0; i < 50; i++) {
    const N = 3 + (i % 5);
    const near = M.nearGap(E.scrambleFromSeed("fog" + i, N), N);
    assert.ok(near.length >= 2 && near.length <= 4 && !near.includes(0));
  }
});

test("both boards mark the same bonus tiles, and every one has to be earned", () => {
  for (let i = 0; i < 80; i++) {
    const N = 3 + (i % 6);
    const seed = "pw" + i;
    const board = E.scrambleFromSeed(seed, N);
    const a = M.powerTiles(seed, board, N);
    assert.deepEqual(a, M.powerTiles(seed, board.slice(), N), "the same seed gives the same tiles");
    assert.ok(a.length <= M.powerCount(N) && a.length >= 1);
    assert.equal(new Set(a.map((p) => p.tile)).size, a.length, "a tile carries one bonus");
    for (const p of a) {
      assert.ok(M.POWERS.includes(p.kind));
      assert.notEqual(board[p.tile - 1], p.tile, "a bonus tile never starts at home");
    }
    assert.deepEqual(M.powersHome(a, board, new Set()), [], "nothing to collect before a move is made");
    for (const p of a) {
      assert.ok(p.dist >= 1, "a marked tile starts away from home");
      assert.equal(M.powerEarned(p, board, 0), false, "no bonus is believed before a move is made");
      assert.equal(M.powerEarned(p, board, p.dist - 1), false, "nor with fewer moves than the tile needs");
      assert.equal(M.powerEarned(p, board, p.dist), true, "enough moves, and a board that has since moved on, is believed");
      assert.equal(M.powerEarned(p, null, "9"), false, "a move count that is not a number proves nothing");
    }
    const solved = E.solvedBoard(N);
    assert.equal(M.powersHome(a, solved, new Set()).length, a.length);
    assert.ok(a.every((p) => M.powerEarned(p, solved, 0)), "a board showing the tile home is proof by itself");
    assert.equal(M.powerEarned(null, solved, 99), false);
    // a loss is sat through, by everyone but one
    // a loss is sat through two times in five: six seconds for a round, ten for a match
    assert.deepEqual([M.LOSS_HOLD.round, M.LOSS_HOLD.match, M.LOSS_ODDS], [6000, 10000, 0.4]);
    assert.equal(M.lossHold("Ada", false, 0), 6000);
    assert.equal(M.lossHold("Ada", true, 0.39), 10000);
    assert.equal(M.lossHold("Ada", false, 0.4), 0, "the dice missed");
    assert.equal(M.lossHold("Ada", true, 0.99), 0);
    assert.equal(M.lossHold("Ada", true, NaN), 0, "a broken roll holds nobody");
    for (const name of ["Joseph", "joseph", "  JOSEPH "]) assert.equal(M.lossHold(name, true, 0), 0, "Joseph is let off");
    for (const name of ["Josephine", "Joseph 2", "", null, undefined]) assert.equal(M.lossHold(name, true, 0), M.LOSS_HOLD.match);
    assert.equal(M.powersHome(a, solved, new Set([a[0].tile])).length, a.length - 1, "a bonus is collected once");
  }
  assert.notDeepEqual(M.powerTiles("one", E.scrambleFromSeed("one", 5), 5), M.powerTiles("two", E.scrambleFromSeed("one", 5), 5));
});

test("bonus tiles are dealt through the solve, one to a stretch, and never left for the last rows", () => {
  const firstKind = new Map();
  for (let i = 0; i < 400; i++) {
    const N = 3 + (i % 8);
    const seed = "deal" + i;
    const board = E.scrambleFromSeed(seed, N);
    const a = M.powerTiles(seed, board, N);
    const top = N * (N - 2);
    const early = [];
    for (let t = 1; t <= top; t++) if (board[t - 1] !== t) early.push(t);
    const tiles = a.map((p) => p.tile);
    assert.deepEqual(tiles, tiles.slice().sort((x, y) => x - y), "in the order they come home");
    assert.equal(new Set(tiles).size, tiles.length);
    if (early.length >= M.powerCount(N)) {
      assert.equal(a.length, M.powerCount(N));
      assert.ok(tiles.every((t) => t <= top), `${N}x${N}: a bonus on the last rows (${tiles})`);
      // one in each stretch of the tiles that are out of place
      tiles.forEach((t, k) => {
        const at = early.indexOf(t);
        assert.ok(at >= Math.floor((k * early.length) / a.length) && at < Math.floor(((k + 1) * early.length) / a.length), `${N}x${N}: ${tiles} of ${early}`);
      });
    } else assert.ok(early.every((t) => tiles.includes(t)), "every tile out of place up top is marked first");
    firstKind.set(a[0].kind, (firstKind.get(a[0].kind) || 0) + 1);
  }
  // no kind is always the early one
  assert.equal(firstKind.size, M.POWERS.length);
  for (const n of firstKind.values()) assert.ok(n > 400 / M.POWERS.length / 2, [...firstKind].join(" "));
  // the deal of 5.10 and 5.11, which a friend on one of those still makes: it must not change
  assert.deepEqual(M.powerTiles("pw7", E.scrambleFromSeed("pw7", 4), 4, false), [
    { tile: 9, kind: "shield", dist: 2 },
    { tile: 3, kind: "shove", dist: 3 },
    { tile: 7, kind: "nail", dist: 1 },
  ]);
  assert.deepEqual(
    M.powerTiles("snap", E.scrambleFromSeed("snap", 6), 6, false).map((p) => p.tile + p.kind),
    ["3shove", "7nail", "16ink", "32shield", "5freeze"],
  );
});

test("the loss dice land about two times in five", () => {
  const rnd = seeded("dice");
  let hits = 0;
  for (let i = 0; i < 5000; i++) if (M.lossHold("Ada", i % 2 === 0, rnd())) hits++;
  assert.ok(hits > 1850 && hits < 2150, String(hits));
});

test("a ladder climbs from 3x3, each board on its own scramble", () => {
  assert.deepEqual(M.ladderSizes(3, 5), [3, 4, 5]);
  assert.deepEqual(M.ladderSizes(4, 8), [4, 5, 6, 7, 8]);
  assert.deepEqual(M.ladderSizes(3, 9).length, 7);
  assert.deepEqual(M.ladderSizes(6, 2), [6]);
  assert.deepEqual(M.ladderSizes(1, 99), [3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(M.stageSeed("abc", 0), "abc");
  assert.notEqual(M.stageSeed("abc", 1), M.stageSeed("abc", 2));
  assert.equal(M.ladderProgress(0, E.scrambleFromSeed("zz", 3), 3) < 1 / 3, true);
  assert.equal(M.ladderProgress(1, E.solvedBoard(4), 3), 2 / 3);
  assert.equal(M.ladderProgress(2, E.solvedBoard(5), 3), 1);
  assert.equal(M.ladderProgress(0, null, 3), 0);
});

test("an engine's climb plays every board in turn on one clock and ends solved", async () => {
  const sizes = M.ladderSizes(3, 5);
  const seeds = sizes.map((_, i) => M.stageSeed("climb", i));
  const plans = await B.planLadder(B.BOTS[4], seeds, sizes, 600, seeded("climb"));
  const boards = sizes.map((n, i) => E.scrambleFromSeed(seeds[i], n));
  const run = new B.LadderRun(plans, boards, sizes, 300);
  const total = run.ms;
  assert.equal(total, Math.round(plans.reduce((t, p) => t + p.ms, 0) + 600));
  let last = { stage: 0, moves: 0 };
  let seen = new Set();
  for (let t = 0; t <= total + 50; t += 40) {
    const s = run.step(t);
    assert.ok(s.stage >= last.stage && s.moves >= last.moves, "the climb never goes backwards");
    assert.equal(run.board.length, run.N * run.N);
    seen.add(run.N);
    last = s;
    if (s.done) break;
  }
  assert.ok(last.done);
  assert.deepEqual([...seen], [3, 4, 5]);
  assert.ok(E.isSolved(run.board));
  assert.equal(last.moves, plans.reduce((t, p) => t + p.moves.length, 0));
  // held up on the first board, the finish moves by exactly that much
  const held = new B.LadderRun(plans, boards, sizes, 300);
  held.delay(5000, 0);
  assert.equal(held.ms, total + 5000);
});

test("in fog an engine takes longer over the same moves", async () => {
  const board = E.scrambleFromSeed("slow", 4);
  const plan = await B.planRace(B.BOTS[3], board, 4, 500, seeded("slow"));
  const run = new B.BotRun(plan, board, 4);
  run.slow(1.5);
  assert.equal(run.ms, Math.round(plan.ms * 1.5));
  assert.ok(run.step(run.ms + 1).done && E.isSolved(run.board));
});

test("room options for the new kinds, and what a friend on 5.9 is offered", () => {
  const r = D.cleanRoom({ mode: "ladder", from: 4, top: 8, swap: 20, mate: "nova" });
  assert.deepEqual([r.mode, r.from, r.top, r.swap, r.mate], ["ladder", 4, 8, 20, "nova"]);
  const bad = D.cleanRoom({ mode: "relay", from: 2, top: 11, swap: 7, mate: "<b>" });
  assert.deepEqual([bad.mode, bad.from, bad.top, bad.swap, bad.mate], ["race", 3, 5, 10, "lantern"], "relay is gone: a room that asks for it is a plain race");
  assert.deepEqual([D.cleanRoom({ from: 7, top: 5 }).from, D.cleanRoom({ from: 7, top: 5 }).top], [7, 8], "a climb goes up");
  assert.deepEqual([D.cleanRoom({ from: 9, top: 4 }).from, D.cleanRoom({ from: 9, top: 4 }).top], [9, 10]);
  assert.equal(D.firstBoard(D.cleanRoom({ mode: "ladder", N: 7, from: 4, top: 6 })), 4);
  assert.equal(D.firstBoard(D.cleanRoom({ mode: "fog", N: 7 })), 7);
  for (const mode of ["fog", "power", "ladder"]) {
    assert.ok(!D.rateable(D.cleanRoom({ mode })), mode + " is not rated");
    const v4 = D.v4Room(D.cleanRoom({ mode, N: 8, to: 12, cap: 60 }));
    assert.deepEqual([v4.mode, v4.N, v4.to, v4.cap], ["race", 8, 12, 60], "5.9 keeps its boards and extras, as a plain race");
    assert.equal(D.oldRoom(D.cleanRoom({ mode, N: 8 })).mode, "race");
  }
  assert.equal(D.v4Room(D.cleanRoom({ mode: "grief" })).mode, "grief");
});

test("the new kinds are logged apart and stay out of the solve times", () => {
  const n = D.load().log.length;
  for (const mode of ["fog", "power", "ladder"]) D.recordRace({ kind: "engine", opp: "Moth", id: "moth", N: 5, result: "w", ms: 900, oppMs: 950, moves: 30, oppElo: 400, rated: false, mode });
  const rows = D.load().log.slice(n);
  assert.deepEqual(rows.map((x) => D.modeOf(x)), ["fog", "power", "ladder"]);
  assert.equal(D.tally(rows).best, 0, "none of them is a plain solve time");
  assert.equal(D.tally(rows).w, 3);
  assert.equal(D.modeOf({ md: "y" }), "relay", "a relay round logged by 5.10 or 5.11 still reads as one");
});

test("rounds group into sittings by opponent and by the breaks between them", () => {
  const min = 60000;
  const row = (t, id, r, N = 4, k = "f") => ({ t, k, o: id, id, N, r });
  const rows = [row(0, "AAA", "w"), row(2 * min, "AAA", "l", 3), row(4 * min, "AAA", "w"), row(5 * min, "BBB", "l"), row(6 * min, "AAA", "w"), row(60 * min, "AAA", "w", 5), row(61 * min, "moth", "d", 4, "e")];
  const s = D.sittings(rows);
  assert.deepEqual(s.map((x) => [x.name, x.w, x.l, x.d, x.sizes]), [["moth", 0, 0, 1, [4]], ["AAA", 1, 0, 0, [5]], ["AAA", 1, 0, 0, [4]], ["BBB", 0, 1, 0, [4]], ["AAA", 2, 1, 0, [3, 4]]], "newest first, a new opponent or a long break starts a new one");
  assert.deepEqual(D.sittings([]), []);
  assert.equal(D.sittings([{ k: "f", o: "X", N: 4, r: "w" }]).length, 1, "a row with no time still counts");
});

test("a picture is one of the known kinds, and a friend is only ever told a pattern or a letter", async () => {
  const A = await import("../web/js/avatar.js");
  assert.deepEqual(A.cleanAvatar(null), { k: "mono", t: "night" });
  assert.deepEqual(A.cleanAvatar({ k: "mark", m: "snake", t: "rose" }), { k: "mark", m: "snake", t: "rose" });
  for (const bad of [{ k: "mark", m: "__proto__", t: "rose" }, { k: "mark", m: "constructor" }, { k: "mark", m: 7 }, { k: "mark" }, "mark", 7, []])
    assert.equal(A.cleanAvatar(bad).k, "mono", "an unknown pattern falls back to the letter: " + JSON.stringify(bad));
  assert.equal(A.cleanAvatar({ k: "mono", t: "toString" }).t, "night", "an unknown colour falls back to the tile colour");
  const photo = { k: "photo", src: "data:image/jpeg;base64,AAAA", t: "lamp" };
  assert.deepEqual(A.cleanAvatar(photo), photo);
  assert.equal(A.cleanAvatar(photo, { photos: false }).k, "mono", "a photo from the other side is never drawn");
  for (const src of ["javascript:alert(1)", "https://example.com/a.png", "data:text/html;base64,AAAA", "data:image/svg+xml;base64,AAAA", 'data:image/png;base64,AA"onerror="x', "data:image/png;base64," + "A".repeat(200000)])
    assert.equal(A.cleanAvatar({ k: "photo", src }).k, "mono", "not a small picture: " + src.slice(0, 40));
  assert.deepEqual(A.publicAvatar(photo), { k: "mono", t: "lamp" }, "the photo stays here; its colour is all that is told");
  assert.deepEqual(A.publicAvatar({ k: "mark", m: "ring", t: "line", src: "x" }), { k: "mark", m: "ring", t: "line" });
  assert.equal(Object.keys(A.MARKS).length, 12);
  assert.ok(Object.values(A.MARKS).every((m) => /^[01]{9}$/.test(m)), "every pattern is nine cells");
  assert.equal(new Set(Object.values(A.MARKS)).size, 12, "no two patterns are the same");
});


test("the loss screen's last line changes from loss to loss and fits what happened", () => {
  const seen = new Set();
  for (let n = 0; n < 40; n++) {
    const line = M.lossTaunt(n, "any");
    assert.ok(typeof line === "string" && line.length > 3 && line.length < 60, line);
    seen.add(line);
  }
  assert.ok(seen.size >= 6, "a pool, not one line");
  assert.notEqual(M.lossTaunt(0, "match"), M.lossTaunt(0, "any"), "a lost match has lines of its own");
  assert.equal(typeof M.lossTaunt(-3.7, "nonsense"), "string");
  assert.equal(typeof M.lossTaunt(NaN), "string");
});

test("a solve's rating is the engine it would have tied, on any board", async () => {
  const S = await import("../web/js/solo-rating.js");
  for (const N of S.SOLO_SIZES) {
    for (const bot of B.BOTS) assert.ok(Math.abs(S.solvePerf(N, B.typicalMs(bot, N)) - bot.elo) <= 1, `${bot.name} on ${N}: tying an engine is worth its rating`);
    let last = Infinity;
    for (let ms = 500; ms < 4000000; ms *= 1.3) {
      const r = S.solvePerf(N, ms);
      assert.ok(r <= last, "a slower solve is never rated higher");
      assert.ok(r >= S.SOLO_FLOOR && r <= S.SOLO_CEIL);
      last = r;
    }
  }
  // the scramble counts where its shortest answer is known: an easy one is worth less, a hard one more, within limits
  const even = S.solvePerf(3, 3000, 22);
  assert.equal(even, S.solvePerf(3, 3000), "an ordinary scramble changes nothing");
  assert.ok(S.solvePerf(3, 3000, 14) < even && S.solvePerf(3, 3000, 28) > even);
  assert.equal(S.solvePerf(3, 3000, 4), S.solvePerf(3, 3000, 10), "the allowance is capped");
  assert.equal(S.solvePerf(3, 3000, 0), even);
  assert.equal(S.solvePerf(4, 1), S.SOLO_CEIL);
  assert.equal(S.solvePerf(4, 1e12), S.SOLO_FLOOR);
  for (const bad of [[2, 5000], [11, 5000], [4, 0], [4, -5], [4, NaN], [4, Infinity]]) assert.equal(S.solvePerf(...bad), null);
});

test("the solo rating moves with every clean solve and ignores the rest", async () => {
  const S = await import("../web/js/solo-rating.js");
  const solve = (id, ms, extra = {}) => ({ id, N: 4, duration: ms, moveCount: 80, date: Number(id.slice(1)) * 1000, mode: "random", ...extra });
  assert.deepEqual(S.soloHistory([]), { rating: null, peak: null, n: 0, rows: [], byId: new Map() });
  const lantern = B.typicalMs(B.botById("lantern"), 4);
  const kiln = B.typicalMs(B.botById("kiln"), 4);
  // the first solve sets it, and solving at the same pace keeps it there
  let h = S.soloHistory([solve("s1", lantern), solve("s2", lantern), solve("s3", lantern)]);
  assert.equal(h.rating, 1000);
  assert.deepEqual(h.rows.map((r) => r.delta), [null, 0, 0]);
  // faster solves pull it up, never by more than the cap, and it closes in on the new pace
  const many = [solve("s1", lantern)];
  for (let i = 2; i <= 120; i++) many.push(solve("s" + i, kiln));
  h = S.soloHistory(many);
  assert.ok(h.rows[1].delta > 0 && h.rows[1].delta <= 40, "an early solve moves it at most 40");
  assert.ok(h.rows.slice(21).every((r) => r.delta >= 0 && r.delta <= 16), "a later one at most 16");
  assert.ok(h.rating > 1380 && h.rating <= 1400, "it settles at the pace being solved at: " + h.rating);
  assert.equal(h.peak, h.rating);
  assert.equal(h.byId.get("s120").after, h.rating);
  // a slow one after that costs something, and the peak stays
  h = S.soloHistory([...many, solve("s121", lantern * 3)]);
  assert.ok(h.rows[120].delta < 0 && h.rows[120].delta >= -16);
  assert.ok(h.peak > h.rating);
  // order is by date, not by where the solve sits in the list
  assert.equal(S.soloHistory([...many].reverse()).rating, S.soloHistory(many).rating);
  // hinted, modded, coached, practice, hand-built, instant and odd-sized solves do not count
  const skip = [{ assisted: true }, { modded: true }, { coached: true }, { practice: true }, { mode: "custom" }, { duration: 150 }, { moveCount: 0 }, { N: 2 }, { N: 12 }];
  h = S.soloHistory([solve("s1", lantern), ...skip.map((x, i) => solve("s" + (i + 2), 800, x))]);
  assert.equal(h.n, 1);
  assert.equal(h.rating, 1000);
  assert.deepEqual([S.signed(6), S.signed(-12), S.signed(0)], ["+6", "-12", "+0"]);
});

test("a blitz goes to the most boards, then to whoever was further into the next", () => {
  const p = (status, count = 0, frac = 0) => ({ status, count, frac, ms: 60000, moves: 0, passed: false });
  assert.equal(M.callRound("blitz", p("solving", 3), p("done", 1)), null, "nobody is called while a clock is running");
  assert.equal(M.callRound("blitz", p("done", 5), p("done", 3)), "host");
  assert.equal(M.callRound("blitz", p("done", 3), p("done", 5)), "guest");
  assert.equal(M.callRound("blitz", p("done", 4, 300), p("done", 4, 700)), "guest");
  assert.equal(M.callRound("blitz", p("done", 4, 700), p("done", 4, 300)), "host");
  assert.equal(M.callRound("blitz", p("done", 4, 500), p("done", 4, 500)), "draw");
  assert.equal(M.callRound("blitz", p("dnf", 9), p("solving", 0)), "guest", "giving up hands it over at once");
  assert.equal(M.callRound("blitz", p("done", 0), p("dnf", 9)), "host");
  assert.equal(M.callRound("blitz", p("dnf"), p("dnf")), "draw");
  assert.equal(M.callRound("blitz", { status: "done" }, { status: "done" }), "draw", "a side that sent no numbers has none");
  assert.equal(M.blitzFrac(E.solvedBoard(4)), 999);
  assert.equal(M.blitzFrac([0, 1, 2, 3, 4, 5, 6, 7, 8]), 0);
  assert.equal(M.blitzFrac(null), 0);
  assert.ok(M.blitzMost(3, 60000) >= 60 && M.blitzMost(3, 60000) < 200);
  assert.ok(M.blitzMost(10, 30000) >= 1);
});

test("a sabotage board is played as handed over, unless it is no board at all", () => {
  const seed = "sabtest";
  const fallback = E.scrambleFromSeed(seed, 4);
  const walk = M.sabWalk(4, 60, seeded("w"));
  assert.equal(walk.length, 60);
  const made = E.solvedBoard(4);
  for (let i = 0; i < walk.length; i++) {
    assert.ok(E.neighbor(made.indexOf(0), walk[i], 4) >= 0, "every step of the walk is a legal move");
    if (i) assert.notEqual(walk[i], E.INV[walk[i - 1]], "and never straight back");
    E.applyMove(made, 4, walk[i]);
  }
  assert.deepEqual(M.sabBoard(made, 4, seed), made, "a board made by hand is the board that is played");
  assert.notEqual(M.sabBoard(made, 4, seed), made, "as a copy");
  assert.deepEqual(M.sabBoard(E.solvedBoard(4), 4, seed), fallback, "one left solved is swapped for the round's scramble");
  assert.deepEqual(M.sabBoard(null, 4, seed), fallback, "and so is one that never came");
  const odd = made.slice();
  const [a, b] = [odd.indexOf(1), odd.indexOf(2)];
  [odd[a], odd[b]] = [odd[b], odd[a]];
  assert.deepEqual(M.sabBoard(odd, 4, seed), fallback, "and one that cannot be solved");
  assert.deepEqual(M.sabBoard(made.slice(0, 9), 4, seed), fallback, "and one of the wrong size");
  assert.ok(M.sabSecs(3) < M.sabSecs(4) && M.sabSecs(4) < M.sabSecs(5) && M.sabSecs(9) === M.sabSecs(10));
});

test("the two new kinds are room options, and a friend on 5.11 gets a plain race instead", () => {
  assert.deepEqual(D.MODES.slice(-2), ["blitz", "sab"]);
  assert.equal(D.cleanRoom({ mode: "blitz", limit: 120 }).mode, "blitz");
  assert.equal(D.cleanRoom({ mode: "blitz", limit: 120 }).limit, 120);
  assert.equal(D.cleanRoom({ mode: "sab" }).mode, "sab");
  for (const mode of D.MODES) {
    const cut = D.v5Room(D.cleanRoom({ mode, N: 4 }));
    assert.equal(cut.mode, D.MODES_V5.includes(mode) ? mode : "race");
    assert.ok(M.MODE_NAMES[mode] && M.MODE_NOTES[mode], mode + " has a name and a line about it");
    assert.ok(!D.rateable(D.cleanRoom({ mode })) || mode === "race", "only a plain race is rated");
  }
  D.clearStats();
  D.recordRace({ kind: "friends", opp: "Ada", id: "", N: 4, result: "w", ms: 0, oppMs: 0, moves: 5, oppMoves: 3, rated: false, mode: "blitz" });
  D.recordRace({ kind: "friends", opp: "Ada", id: "", N: 4, result: "l", ms: 9000, oppMs: 8000, moves: 70, rated: false, mode: "sab" });
  const rows = D.load().log.slice(-2);
  assert.deepEqual(rows.map((x) => D.modeOf(x)), ["blitz", "sab"]);
  assert.deepEqual([rows[0].m, rows[0].om, rows[0].ms], [5, 3, 0], "a blitz is logged by boards");
  assert.equal(D.tally(rows).best, 0, "neither is a plain solve time");
});

test("numbered messages are acted on in the order they were sent", () => {
  const box = new M.Inbox();
  assert.deepEqual(box.take(1, "hello"), { ack: true, out: ["hello"] });
  assert.deepEqual(box.take(1, "hello"), { ack: true, out: [] }, "a repeat is confirmed again and dropped");
  // the first message of a new line went missing: what followed it waits, then all of it comes out in order
  const late = new M.Inbox();
  assert.deepEqual(late.take(2, "ready"), { ack: true, out: [] });
  assert.deepEqual(late.take(3, "start"), { ack: true, out: [] });
  assert.deepEqual(late.take(3, "start"), { ack: true, out: [] });
  assert.deepEqual(late.take(1, "hello"), { ack: true, out: ["hello", "ready", "start"] });
  assert.deepEqual(late.take(4, "done"), { ack: true, out: ["done"] });
  assert.deepEqual(late.take(2, "ready"), { ack: true, out: [] }, "and none of it twice");
  // a gap further on
  assert.deepEqual(late.take(6, "b"), { ack: true, out: [] });
  assert.deepEqual(late.take(5, "a"), { ack: true, out: ["a", "b"] });
  // numbers that are no numbers, and a flood of far-off ones
  for (const bad of [0, -1, 1.5, "2", null, NaN]) assert.deepEqual(box.take(bad, "x"), { ack: false, out: [] });
  const small = new M.Inbox(3);
  for (let q = 10; q < 13; q++) assert.equal(small.take(q, q).ack, true);
  assert.deepEqual(small.take(99, "x"), { ack: false, out: [] }, "no room: left unconfirmed, so it comes again");
  assert.deepEqual(small.take(1, "first"), { ack: true, out: ["first"] }, "the one that is due always gets in");
});

test("a look is off, or a tenth of a second up to a minute", () => {
  assert.equal(L.cleanLook(0), 0);
  assert.equal(L.cleanLook(0.1), 0.1);
  assert.equal(L.cleanLook("0.5"), 0.5);
  assert.equal(L.cleanLook(2.449), 2.45, "kept to two decimals");
  assert.equal(L.cleanLook(0.05), 0.05);
  assert.equal(L.cleanLook(0.01), 0.01);
  assert.equal(L.cleanLook(0.004), 0, "too short to be a look at all");
  assert.equal(L.cleanLook(900), L.MAX_LOOK);
  for (const bad of [null, undefined, "", "soon", NaN, -3, Infinity, {}]) assert.equal(L.cleanLook(bad), 0, String(bad));
  // typed into a box it is never off: there is a button for that
  assert.equal(L.typedLook("0"), 0.01);
  assert.equal(L.typedLook("-4"), 0.01);
  assert.equal(L.typedLook("abc"), 0.01);
  assert.equal(L.typedLook("7.25"), 7.25);
  assert.equal(L.typedLook("0.033"), 0.03);
  assert.equal(L.typedLook("1e9"), L.MAX_LOOK);
  assert.ok(L.LOOKS.every((s) => L.cleanLook(s) === s), "every look on offer is a clean one");
  assert.equal(L.lookWords(0, true), "");
  assert.equal(L.lookWords(0.5, true), "0.5 s look, inclusive");
  assert.equal(L.lookWords(3, false), "3 s look, exclusive");
});

test("sabotage takes nothing from the room's look", () => {
  assert.equal(L.lookOf({ mode: "race", look: 2 }), 2);
  assert.equal(L.lookOf({ mode: "sab", look: 2 }), 0);
  assert.equal(L.lookOf({ mode: "race", look: "x" }), 0);
  assert.equal(L.lookOf(null), 0);
});

test("a room keeps a clean look, and older friends get a plain countdown", () => {
  const base = D.cleanRoom(null);
  assert.equal(base.look, 0);
  assert.equal(base.lookIn, true);
  const r = D.cleanRoom({ look: 0.5, lookIn: false });
  assert.equal(r.look, 0.5);
  assert.equal(r.lookIn, false);
  assert.equal(D.cleanRoom({ look: 500 }).look, 60);
  assert.equal(D.cleanRoom({ look: "x" }).look, 0);
  assert.equal(D.cleanRoom({ look: -1, lookIn: "yes" }).lookIn, true, "only a real yes or no is taken");
  assert.ok(D.rateable(D.cleanRoom({ look: 0.5 })), "a look is the same for both sides: still rated");
  // 5.12: no look, and the board stays hidden through the countdown as it would have under one
  for (const lookIn of [true, false]) {
    const old = D.v6Room(D.cleanRoom({ look: 2, lookIn, peek: true, mode: "blitz" }));
    assert.equal(old.look, 0);
    assert.equal(old.peek, false);
    assert.equal(old.mode, "blitz", "5.12 has every kind of round");
  }
  assert.equal(D.v6Room(D.cleanRoom({ peek: true })).peek, true, "with no look the room is as it was");
  const sab = D.v6Room(D.cleanRoom({ mode: "sab", look: 2, peek: true }));
  assert.equal(sab.peek, true, "and so is a sabotage room, which has no look of the room's");
  assert.equal(sab.look, 0);
  // and further back
  const v5 = D.v5Room(D.cleanRoom({ look: 2, lookIn: false, mode: "blitz" }));
  assert.equal(v5.look, 0);
  assert.equal(v5.mode, "race");
  assert.equal(D.v4Room(D.cleanRoom({ look: 2 })).look, 0);
  assert.equal(D.oldRoom(D.cleanRoom({ look: 2 })).look, 0);
});

test("a game under a look holds every move; inclusive waits for the first one, exclusive never stops", () => {
  const board = [1, 2, 3, 4, 5, 6, 7, 0, 8];
  const dir = [0, 1, 2, 3].find((d) => E.neighbor(7, d, 3) === 8);
  const real = performance.now.bind(performance);
  let now = 1000;
  performance.now = () => now;
  try {
    // inclusive: the look counts up on the clock, which then stands at the look until the first move
    let g = new Game({ N: 3, board });
    let started = 0;
    g.on((type) => type === "start" && started++);
    g.lockUntil = now + 500;
    g.lead = 500;
    g.leadFrom = now;
    assert.equal(g.elapsed(), 0);
    now = 1300;
    assert.equal(g.elapsed(), 300, "the look is counting");
    assert.equal(g.move(dir), false, "held during the look");
    assert.equal(g.status, "ready");
    now = 9000;
    assert.equal(g.elapsed(), 500, "and stands at the look, however long the wait");
    assert.equal(started, 0);
    assert.equal(g.move(dir), true);
    assert.equal(started, 1);
    assert.equal(g.status, "solved");
    assert.equal(g.elapsed(), 500, "the look, plus nothing: the move that started it ended it");
    assert.equal(g.times[0], 500);
    g = new Game({ N: 3, board: [1, 2, 3, 4, 5, 6, 0, 7, 8] });
    g.lead = 500;
    g.leadFrom = 1000;
    now = 4000;
    const first = [0, 1, 2, 3].find((d) => E.neighbor(6, d, 3) === 7);
    assert.equal(g.move(first), true);
    now = 4250;
    assert.equal(g.elapsed(), 750, "the look plus the time since the first move");
    // exclusive: the clock starts with the board and runs through the look
    g = new Game({ N: 3, board });
    started = 0;
    g.on((type) => type === "start" && started++);
    now = 1000;
    g.lockUntil = now + 500;
    assert.equal(g.begin(now), true);
    assert.equal(g.begin(now), false, "only once");
    assert.equal(g.status, "running");
    now = 1400;
    assert.equal(g.canMove(dir), false);
    assert.equal(g.move(dir), false, "held during the look");
    now = 2200;
    assert.equal(g.move(dir), true);
    assert.equal(g.elapsed(), 1200, "everything from the board showing");
    assert.equal(started, 1);
    // and with no look nothing has changed: the clock starts on the first move
    g = new Game({ N: 3, board });
    now = 5000;
    assert.equal(g.elapsed(), 0);
    assert.equal(g.move(dir), true);
    assert.equal(g.t0, 5000);
  } finally {
    performance.now = real;
  }
});
