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
    assert.equal(M.lossHold("Ada", false), 5000);
    assert.equal(M.lossHold("Ada", true), 8000);
    for (const name of ["Joseph", "joseph", "  JOSEPH "]) assert.equal(M.lossHold(name, true), 0, "Joseph is let off");
    for (const name of ["Josephine", "Joseph 2", "", null, undefined]) assert.equal(M.lossHold(name, false), 5000);
    assert.equal(M.powersHome(a, solved, new Set([a[0].tile])).length, a.length - 1, "a bonus is collected once");
  }
  assert.notDeepEqual(M.powerTiles("one", E.scrambleFromSeed("one", 5), 5), M.powerTiles("two", E.scrambleFromSeed("one", 5), 5));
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

test("a relay changes hands every few moves, and I go first", () => {
  assert.equal(M.relayTurn(0, 10), "me");
  assert.equal(M.relayTurn(9, 10), "me");
  assert.equal(M.relayTurn(10, 10), "mate");
  assert.equal(M.relayTurn(19, 10), "mate");
  assert.equal(M.relayTurn(20, 10), "me");
  assert.equal(M.relayLeft(0, 5), 5);
  assert.equal(M.relayLeft(4, 5), 1);
  assert.equal(M.relayLeft(5, 5), 5);
  assert.ok(B.mateBeat(B.BOTS[0], 4) > B.mateBeat(B.BOTS[5], 4));
});

test("room options for the new kinds, and what a friend on 5.9 is offered", () => {
  const r = D.cleanRoom({ mode: "ladder", from: 4, top: 8, swap: 20, mate: "nova" });
  assert.deepEqual([r.mode, r.from, r.top, r.swap, r.mate], ["ladder", 4, 8, 20, "nova"]);
  const bad = D.cleanRoom({ mode: "relay", from: 2, top: 11, swap: 7, mate: "<b>" });
  assert.deepEqual([bad.mode, bad.from, bad.top, bad.swap, bad.mate], ["relay", 3, 5, 10, "lantern"]);
  assert.deepEqual([D.cleanRoom({ from: 7, top: 5 }).from, D.cleanRoom({ from: 7, top: 5 }).top], [7, 8], "a climb goes up");
  assert.deepEqual([D.cleanRoom({ from: 9, top: 4 }).from, D.cleanRoom({ from: 9, top: 4 }).top], [9, 10]);
  assert.equal(D.firstBoard(D.cleanRoom({ mode: "ladder", N: 7, from: 4, top: 6 })), 4);
  assert.equal(D.firstBoard(D.cleanRoom({ mode: "fog", N: 7 })), 7);
  for (const mode of ["fog", "power", "ladder", "relay"]) {
    assert.ok(!D.rateable(D.cleanRoom({ mode })), mode + " is not rated");
    const v4 = D.v4Room(D.cleanRoom({ mode, N: 8, to: 12, cap: 60 }));
    assert.deepEqual([v4.mode, v4.N, v4.to, v4.cap], ["race", 8, 12, 60], "5.9 keeps its boards and extras, as a plain race");
    assert.equal(D.oldRoom(D.cleanRoom({ mode, N: 8 })).mode, "race");
  }
  assert.equal(D.v4Room(D.cleanRoom({ mode: "grief" })).mode, "grief");
});

test("the new kinds are logged apart and stay out of the solve times", () => {
  const n = D.load().log.length;
  for (const mode of ["fog", "power", "ladder", "relay"]) D.recordRace({ kind: "engine", opp: "Moth", id: "moth", N: 5, result: "w", ms: 900, oppMs: 950, moves: 30, oppElo: 400, rated: false, mode });
  const rows = D.load().log.slice(n);
  assert.deepEqual(rows.map((x) => D.modeOf(x)), ["fog", "power", "ladder", "relay"]);
  assert.equal(D.tally(rows).best, 0, "none of them is a plain solve time");
  assert.equal(D.tally(rows).w, 4);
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
