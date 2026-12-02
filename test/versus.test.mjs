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
  assert.equal(M.callRound("opt", player("done", 20000, 58), player("done", 5000, 58)), "guest", "same length: first to find it");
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
