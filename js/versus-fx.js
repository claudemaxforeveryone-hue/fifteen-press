// The showy bits of 1v1: a notice that can be answered from any page, paper and sparks for a win,
// the card that opens a match, and everything a grief looks like when it flies and lands.
// Every moving thing here checks motion.reduced first: with motion reduced the state still changes, nothing travels.
import { h } from "./ui.js";
import { motion, replay } from "./motion.js";

let stack = null;

/**
 * A notice at the top of the window with one or two buttons. Returns a function that removes it.
 * opts: { title, text, actions: [{ label, primary, run }], ms }
 */
export function notice({ title, text, actions = [], ms = 40000 }) {
  if (!stack) {
    stack = h("div", { class: "vs-notices", role: "region", "aria-label": "1v1 notices" });
    document.body.appendChild(stack);
  }
  let timer = 0;
  const close = () => {
    clearTimeout(timer);
    el.remove();
  };
  const el = h(
    "div",
    { class: "vs-notice", role: "alertdialog", "aria-label": title },
    h("div", { class: "vs-notice-text" }, h("b", null, title), text ? h("span", null, text) : null),
    h(
      "div",
      { class: "vs-notice-actions" },
      actions.map((a) =>
        h(
          "button",
          {
            class: "btn btn--small" + (a.primary ? " btn--primary" : " btn--ghost"),
            type: "button",
            onclick: () => {
              close();
              if (a.run) a.run();
            },
          },
          a.label,
        ),
      ),
    ),
  );
  stack.appendChild(el);
  if (ms) timer = setTimeout(close, ms);
  return close;
}

/* ---------- colours ---------- */

function token(name, fallback) {
  return (getComputedStyle(document.documentElement).getPropertyValue(name) || "").trim() || fallback;
}
function inks() {
  return [token("--spot", "#f4c58a"), token("--ink-c", "#eaa7bd"), token("--ink", "#e3e8fb"), token("--spot", "#f4c58a")];
}
/** The colour each grief wears, read from the theme so a canvas can draw with it. */
export function toneOf(kind) {
  if (kind === "freeze") return "#a9dcff";
  if (kind === "ink") return token("--ink-c", "#eaa7bd");
  if (kind === "nail") return token("--alert", "#ff8a8a");
  if (kind === "shield") return "#b9f0d0";
  return token("--spot", "#f4c58a");
}

/* ---------- particles: one canvas over the window, shared by every burst ---------- */

const P = { canvas: null, g: null, bits: [], raf: 0, last: 0, W: 0, H: 0 };

function addBits(bits) {
  if (motion.reduced || !bits.length) return;
  if (!P.canvas) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    P.W = window.innerWidth;
    P.H = window.innerHeight;
    P.canvas = h("canvas", { class: "vs-confetti", "aria-hidden": "true" });
    P.canvas.width = Math.round(P.W * dpr);
    P.canvas.height = Math.round(P.H * dpr);
    document.body.appendChild(P.canvas);
    P.g = P.canvas.getContext("2d");
    P.g.scale(dpr, dpr);
  }
  const now = performance.now();
  for (const b of bits) {
    b.born = now + (b.delay || 0);
    P.bits.push(b);
  }
  if (!P.raf) {
    P.last = now;
    P.raf = requestAnimationFrame(frame);
  }
}

function frame(now) {
  const dt = Math.min(0.05, (now - P.last) / 1000);
  P.last = now;
  const g = P.g;
  g.clearRect(0, 0, P.W, P.H);
  let alive = 0;
  for (const b of P.bits) {
    const age = now - b.born;
    if (age < 0) {
      alive++;
      continue;
    }
    if (age > b.life) continue;
    alive++;
    b.vy += b.gravity * dt;
    b.vx *= 1 - b.drag * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.a += b.spin * dt;
    g.save();
    g.globalAlpha = Math.max(0, Math.min(1, (b.life - age) / b.fade));
    g.translate(b.x, b.y);
    g.rotate(b.a);
    if (b.flip) g.scale(1, Math.cos((age / 1000) * b.flip));
    g.fillStyle = b.color;
    g.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
    g.restore();
  }
  if (alive) {
    if (alive < P.bits.length) P.bits = P.bits.filter((b) => now - b.born <= b.life);
    P.raf = requestAnimationFrame(frame);
  } else stopParticles();
}

function stopParticles() {
  cancelAnimationFrame(P.raf);
  P.raf = 0;
  P.bits = [];
  if (P.canvas) P.canvas.remove();
  P.canvas = P.g = null;
}

/**
 * Paper offcuts thrown up from an element and left to fall. big = a match, not just a round.
 * Does nothing when motion is reduced.
 */
export function confetti(anchor, { big = false } = {}) {
  if (motion.reduced || !anchor || !anchor.isConnected) return;
  const box = anchor.getBoundingClientRect();
  const colors = inks();
  const count = big ? 170 : 70;
  const life = big ? 3400 : 2000;
  const bits = [];
  for (let i = 0; i < count; i++) {
    const fromLeft = i % 2 === 0;
    const spread = big ? 1 : 0.7;
    bits.push({
      x: box.left + box.width * (big ? Math.random() : 0.2 + Math.random() * 0.6),
      y: box.top + box.height * (big ? 0.35 : 0.5),
      vx: (fromLeft ? -1 : 1) * (40 + Math.random() * 260) * spread,
      vy: -(260 + Math.random() * 420) * (big ? 1.15 : 1),
      w: 5 + Math.random() * 6,
      h: 3 + Math.random() * 7,
      spin: (Math.random() - 0.5) * 12,
      a: Math.random() * Math.PI,
      flip: 2 + Math.random() * 5,
      color: colors[i % colors.length],
      delay: big ? Math.random() * 500 : Math.random() * 90,
      gravity: 900,
      drag: 0.9,
      life,
      fade: 500,
    });
  }
  addBits(bits);
}

/** Sparks from one point, flying out evenly and falling away. */
function sparkBurst(x, y, { count = 44, colors, speed = 380, delay = 0, life = 1300, gravity = 520, size = 5 }) {
  const bits = [];
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + Math.random() * 0.3;
    const v = speed * (0.35 + Math.random() * 0.65);
    bits.push({
      x,
      y,
      vx: Math.cos(ang) * v,
      vy: Math.sin(ang) * v,
      w: size * (0.6 + Math.random() * 0.8),
      h: size * (0.6 + Math.random() * 0.8),
      spin: (Math.random() - 0.5) * 8,
      a: Math.random() * Math.PI,
      flip: 0,
      color: colors[i % colors.length],
      delay,
      gravity,
      drag: 1.6,
      life: life * (0.7 + Math.random() * 0.3),
      fade: 450,
    });
  }
  return bits;
}

/** A match won: a handful of bursts going off one after another over the room. */
export function fireworks(anchor) {
  if (motion.reduced || !anchor || !anchor.isConnected) return;
  const box = anchor.getBoundingClientRect();
  const colors = inks();
  const bits = [];
  for (let k = 0; k < 5; k++) {
    const x = box.left + box.width * (0.12 + Math.random() * 0.76);
    const y = box.top + Math.min(box.height, window.innerHeight) * (0.1 + Math.random() * 0.4);
    bits.push(...sparkBurst(x, y, { colors: [colors[k % 3], colors[(k + 1) % 3]], delay: 250 + k * 260, speed: 300 + Math.random() * 160 }));
  }
  addBits(bits);
}

/** Splinters thrown out of an element's whole face: ice letting go, a nail pulled. */
export function shards(el, color, { count = 28, speed = 320 } = {}) {
  if (motion.reduced || !el || !el.isConnected) return;
  const box = el.getBoundingClientRect();
  const cx = box.left + box.width / 2,
    cy = box.top + box.height / 2;
  const bits = [];
  for (let i = 0; i < count; i++) {
    const x = box.left + Math.random() * box.width,
      y = box.top + Math.random() * box.height;
    const ang = Math.atan2(y - cy, x - cx) + (Math.random() - 0.5) * 0.6;
    const v = speed * (0.4 + Math.random() * 0.6);
    bits.push({
      x,
      y,
      vx: Math.cos(ang) * v,
      vy: Math.sin(ang) * v - 80,
      w: 3 + Math.random() * 9,
      h: 2 + Math.random() * 5,
      spin: (Math.random() - 0.5) * 14,
      a: Math.random() * Math.PI,
      flip: 0,
      color,
      delay: 0,
      gravity: 1100,
      drag: 1.2,
      life: 520 + Math.random() * 260,
      fade: 260,
    });
  }
  addBits(bits);
}

/* ---------- a grief on its way, and landing ---------- */

const centre = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

/**
 * A streak of colour from one element to another. Resolves as it arrives
 * (at once when motion is reduced, so whatever lands still lands).
 */
export function streak(from, to, color, ms = 240) {
  return new Promise((resolve) => {
    if (motion.reduced || !from || !to || !from.isConnected || !to.isConnected || typeof document.body.animate !== "function") return resolve();
    const a = centre(from),
      b = centre(to);
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 24) return resolve();
    const tail = Math.min(140, len * 0.45);
    const el = h("div", { class: "vs-streak", "aria-hidden": "true" });
    el.style.setProperty("--vs-tone", color);
    el.style.width = tail + "px";
    el.style.left = a.x - tail + "px";
    el.style.top = a.y + "px";
    document.body.appendChild(el);
    const turn = `rotate(${Math.atan2(dy, dx)}rad)`;
    const anim = el.animate(
      [
        { transform: `${turn} translateX(0) scaleX(0.15)`, opacity: 0.4 },
        { transform: `${turn} translateX(${len * 0.55}px) scaleX(1)`, opacity: 1, offset: 0.6 },
        { transform: `${turn} translateX(${len}px) scaleX(0.25)`, opacity: 1 },
      ],
      { duration: ms, easing: "cubic-bezier(0.77, 0, 0.175, 1)" },
    );
    const done = () => {
      el.remove();
      resolve();
    };
    anim.onfinish = done;
    anim.oncancel = done;
  });
}

/** A square ring that opens out from an element and fades: something just hit it. */
export function ring(el, color) {
  if (motion.reduced || !el || !el.isConnected || typeof document.body.animate !== "function") return;
  const r = el.getBoundingClientRect();
  const out = h("div", { class: "vs-ring", "aria-hidden": "true" });
  out.style.setProperty("--vs-tone", color || "var(--spot)");
  Object.assign(out.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
  document.body.appendChild(out);
  const anim = out.animate(
    [
      { transform: "scale(0.96)", opacity: 0.9 },
      { transform: "scale(1.07)", opacity: 0 },
    ],
    { duration: 380, easing: "cubic-bezier(0.2, 0, 0, 1)" },
  );
  anim.onfinish = anim.oncancel = () => out.remove();
}

/** Plays a one shot class on an element and takes it off again when it has run. */
export function flash(el, cls, ms = 400) {
  if (!el || motion.reduced) return;
  replay(el, cls);
  clearTimeout(el["_" + cls]);
  el["_" + cls] = setTimeout(() => el.classList.remove(cls), ms);
}

/** Sets a word letter by letter, each with its place in line, so CSS can bring them in one after another. */
export function letters(el, text) {
  el.textContent = "";
  el.setAttribute("aria-label", text);
  [...text].forEach((ch, i) => {
    const s = h("span", { class: "vs-letter", "aria-hidden": "true" }, ch === " " ? " " : ch);
    s.style.setProperty("--i", i);
    el.appendChild(s);
  });
}

/**
 * The card that opens a match: the two names come in from either side and meet.
 * It sits over the board, never takes a click, and goes by itself. Returns a function that removes it early.
 */
export function versusCard(host, { me, opp, myElo, oppElo, words }) {
  if (!host || !host.isConnected) return () => {};
  for (const old of host.querySelectorAll(".vs-card")) old.remove();
  if (motion.reduced) return () => {};
  const side = (cls, name, elo) => h("div", { class: "vs-card-side " + cls }, h("b", null, name), elo != null ? h("small", { class: "tnum" }, elo) : null);
  const el = h(
    "div",
    { class: "vs-card", "aria-hidden": "true" },
    h("div", { class: "vs-card-row" }, side("vs-card-me", me, myElo), h("i", { class: "vs-card-x" }, "vs"), side("vs-card-opp", opp, oppElo)),
    words ? h("div", { class: "vs-card-words" }, words) : null,
  );
  host.appendChild(el);
  let t1 = 0,
    t2 = 0;
  const close = () => {
    clearTimeout(t1);
    clearTimeout(t2);
    el.remove();
  };
  t1 = setTimeout(() => el.classList.add("is-leaving"), 1500);
  t2 = setTimeout(close, 1800);
  return close;
}

/** Counts a number up or down to its new value over a short moment. */
export function countTo(el, from, to, ms = 700) {
  if (motion.reduced || from === to) {
    el.textContent = String(to);
    return;
  }
  const t0 = performance.now();
  const step = (now) => {
    if (!el.isConnected) return;
    const k = Math.min(1, (now - t0) / ms);
    const eased = 1 - (1 - k) ** 3;
    el.textContent = String(Math.round(from + (to - from) * eased));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ---------- 5.10: the big moments. A round won, a round lost, match point, the match itself ---------- */

/** Two cannons of paper from the foot of an element, firing in over it: a round won. */
export function cannons(anchor, { big = false } = {}) {
  if (motion.reduced || !anchor || !anchor.isConnected) return;
  const box = anchor.getBoundingClientRect();
  const colors = inks();
  const each = big ? 90 : 46;
  const bits = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < each; i++) {
      // aimed up and inwards, fanned out
      const ang = -Math.PI / 2 - side * 0.5 + (Math.random() - 0.5) * 0.9;
      const v = (big ? 900 : 700) * (0.45 + Math.random() * 0.55);
      bits.push({
        x: side < 0 ? box.left : box.right,
        y: box.bottom,
        vx: Math.cos(ang) * v,
        vy: Math.sin(ang) * v,
        w: 5 + Math.random() * 6,
        h: 3 + Math.random() * 7,
        spin: (Math.random() - 0.5) * 12,
        a: Math.random() * Math.PI,
        flip: 2 + Math.random() * 5,
        color: colors[i % colors.length],
        delay: Math.random() * (big ? 260 : 120),
        gravity: 1000,
        drag: 1.1,
        life: big ? 3200 : 2200,
        fade: 500,
      });
    }
  }
  addBits(bits);
}

/** A few grey flecks let go from the top of an element and drifting down: a round that got away. */
export function ash(anchor, { count = 26 } = {}) {
  if (motion.reduced || !anchor || !anchor.isConnected) return;
  const box = anchor.getBoundingClientRect();
  const colors = [token("--ink-3", "#8c96b4"), token("--faint", "#5d6888"), token("--rule", "#232e4d")];
  const bits = [];
  for (let i = 0; i < count; i++) {
    bits.push({
      x: box.left + Math.random() * box.width,
      y: box.top + Math.random() * box.height * 0.3,
      vx: (Math.random() - 0.5) * 50,
      vy: 20 + Math.random() * 60,
      w: 2 + Math.random() * 4,
      h: 2 + Math.random() * 4,
      spin: (Math.random() - 0.5) * 3,
      a: Math.random() * Math.PI,
      flip: 1 + Math.random() * 2,
      color: colors[i % colors.length],
      delay: Math.random() * 500,
      gravity: 90,
      drag: 0.4,
      life: 1900 + Math.random() * 700,
      fade: 700,
    });
  }
  addBits(bits);
}

/** A long show of fireworks: bursts walking across the room for a few seconds. A match won. */
export function finaleSky(anchor, ms = 3600) {
  if (motion.reduced || !anchor || !anchor.isConnected) return;
  const colors = inks();
  const W = window.innerWidth,
    H = window.innerHeight;
  const bits = [];
  const shots = Math.round(ms / 330);
  for (let k = 0; k < shots; k++) {
    const x = W * (0.1 + Math.random() * 0.8);
    const y = H * (0.12 + Math.random() * 0.4);
    bits.push(...sparkBurst(x, y, { colors: [colors[k % 3], colors[(k + 1) % 3]], delay: 200 + k * 330 + Math.random() * 120, speed: 300 + Math.random() * 220, count: 40 + Math.floor(Math.random() * 20) }));
  }
  addBits(bits);
}

/** Runs a time up from nothing to where it ended, so the number is felt as well as read. fmt turns ms into text. */
export function timeRoll(el, to, fmt, ms = 620) {
  if (motion.reduced || !(to > 0)) {
    el.textContent = fmt(to);
    return;
  }
  const t0 = performance.now();
  const step = (now) => {
    if (!el.isConnected) return;
    const k = Math.min(1, (now - t0) / ms);
    el.textContent = fmt(to * (1 - (1 - k) ** 3));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/**
 * Match point, said across the top of the board as the countdown starts. who: "me", "opp" or "both".
 * It never takes a click and goes by itself.
 */
export function matchPoint(host, { who, name }) {
  if (!host || !host.isConnected || motion.reduced) return;
  for (const old of host.querySelectorAll(".vs-mp")) old.remove();
  const el = h("div", { class: "vs-mp", "aria-hidden": "true", "data-who": who }, h("b", null, "match point"), h("small", null, who === "both" ? "next round takes it" : who === "me" ? "one more and it is yours" : `${name} needs one more`));
  host.appendChild(el);
  setTimeout(() => el.classList.add("is-leaving"), 1700);
  setTimeout(() => el.remove(), 2050);
}

/**
 * The end of a match, over the whole window: the word, the score counting up, every round as a pip, the rating.
 * It takes one click (or the next key the room handles) to go, and goes by itself after a while.
 * opts: { won, me, opp, score: { me, opp }, rounds: ["w"|"l"|"d"], target, rating, onPip(won, i) }
 * Returns a function that removes it.
 */
export function finale(opts) {
  for (const old of document.querySelectorAll(".vs-finale")) old.remove();
  if (motion.reduced) return () => {};
  const { won, me, opp, score, rounds = [], target, rating, onPip } = opts;
  const word = h("div", { class: "vs-finale-word" });
  letters(word, won ? "match won" : "match lost");
  const mine = h("b", null, "0");
  const theirs = h("b", null, "0");
  const shown = rounds.slice(-40);
  const gap = Math.max(26, Math.min(95, 1500 / Math.max(1, shown.length)));
  const pips = shown.map((x, i) => {
    const p = h("i", { class: x === "w" ? "is-w" : x === "l" ? "is-l" : "is-d" });
    p.style.setProperty("--i", i);
    p.style.setProperty("--gap", gap + "ms");
    return p;
  });
  const el = h(
    "div",
    { class: "vs-finale", "data-tone": won ? "good" : "bad", role: "status", "aria-label": `${won ? "Match won" : "Match lost"}, ${score.me} to ${score.opp}` },
    h(
      "div",
      { class: "vs-finale-in", "aria-hidden": "true" },
      target ? h("div", { class: "label vs-finale-kicker" }, `first to ${target}`) : null,
      word,
      h("div", { class: "vs-finale-score tnum" }, h("span", { class: "vs-finale-name" }, me), mine, h("i", null, ":"), theirs, h("span", { class: "vs-finale-name" }, opp)),
      h("div", { class: "vs-finale-pips" }, pips),
      rating != null ? h("div", { class: "vs-finale-elo tnum" }, "rating ", h("b", null, rating)) : null,
      h("div", { class: "label vs-finale-hint" }, "click, or space for a new match"),
    ),
  );
  document.body.appendChild(el);
  const timers = [];
  let gone = false;
  const close = () => {
    if (gone) return;
    gone = true;
    timers.forEach(clearTimeout);
    el.classList.add("is-leaving");
    setTimeout(() => el.remove(), 260);
  };
  el.addEventListener("click", close);
  // the score counts up once the word is set, then the rounds tick by
  timers.push(
    setTimeout(() => {
      countTo(mine, 0, score.me, 500);
      countTo(theirs, 0, score.opp, 500);
    }, 620),
  );
  shown.forEach((x, i) => timers.push(setTimeout(() => onPip && onPip(x === "w", i), 1050 + i * gap)));
  timers.push(setTimeout(close, (won ? 6200 : 4600) + shown.length * gap));
  return close;
}

/**
 * A loss, over the whole window, for as long as it is to be sat through. Nothing under it can be reached, and no
 * key, click or scroll sends it away: it goes when its owner closes it. Space or Enter is no way out either, it
 * only asks for the next round to be readied the moment this ends.
 * opts: { ms, word, lines: [text], waiting: text, canReady, still, from: the board it broke out of,
 *         onReady(), onSecond(secondsLeft), onLine(i) }
 * Returns { close(), setQueued(on) }.
 */
export function lossScreen(opts) {
  for (const old of document.querySelectorAll(".vs-loss")) old.remove();
  const { ms, word, lines = [], taunt = "", waiting = "", canReady = false, from = null, onReady, onSecond, onLine } = opts;
  const still = !!opts.still || motion.reduced;
  const born = performance.now();
  const READY = "space: ready the moment this ends";
  const wordEl = h("h2", { class: "vs-loss-word" });
  if (still) wordEl.textContent = word;
  else letters(wordEl, word);
  // the facts come one at a time, and all of them are up before half the time has gone
  const step = Math.max(260, Math.min(750, (ms * 0.42) / Math.max(1, lines.length)));
  const rows = lines.map((text, i) => {
    const p = h("p", { class: "vs-loss-line" }, text);
    p.style.setProperty("--at", Math.round(850 + i * step) + "ms");
    return p;
  });
  if (taunt) {
    const p = h("p", { class: "vs-loss-line vs-loss-taunt" }, taunt);
    p.style.setProperty("--at", Math.round(850 + lines.length * step + 500) + "ms");
    rows.push(p);
  }
  const count = h("b", { class: "vs-loss-count tnum", "aria-hidden": "true" }, String(Math.ceil(ms / 1000)));
  const hint = h("p", { class: "label vs-loss-hint", "aria-live": "polite" }, canReady ? READY : "");
  const bar = h("i", { class: "vs-loss-bar", "aria-hidden": "true" });
  const el = h(
    "div",
    { class: "vs-loss" + (still ? " is-still" : ""), role: "alertdialog", "aria-modal": "true", "aria-label": [word, ...lines, taunt].filter(Boolean).join(" "), tabindex: "-1" },
    h("div", { class: "vs-loss-in" }, wordEl, h("div", { class: "vs-loss-lines" }, rows)),
    h("div", { class: "vs-loss-foot" }, h("div", { class: "vs-loss-wait" }, waiting ? h("p", null, waiting) : null, hint), count),
    bar,
  );
  // where the keyboard was, to hand it back afterwards, and the page under the screen, which is out of reach meanwhile
  const before = document.activeElement;
  const under = [...document.querySelectorAll("#main, .masthead .drawers, .masthead .player-chip")].filter((x) => !x.inert);
  document.body.appendChild(el);
  document.documentElement.classList.add("vs-held");
  for (const x of under) x.inert = true;
  let gone = false;
  let queued = false;
  let raf = 0;
  let shown = Math.ceil(ms / 1000);
  const timers = [];

  // nothing reaches the page: not a shortcut, not the tab key, not a reload. the window's own keys are left alone
  const keys = (e) => {
    // the window's own buttons keep their keys
    if (e.target && e.target.closest && e.target.closest(".winbtns") && e.key !== "Escape") return;
    e.stopImmediatePropagation();
    if (e.key === "F11" || e.key === "F12" || (e.altKey && e.key === "F4")) return;
    e.preventDefault();
    if (e.type === "keydown" && !e.repeat && (e.key === " " || e.key === "Enter") && canReady && !queued) {
      // kept only if there is still a room to be ready in
      if (onReady && onReady() === false) return;
      queued = true;
      hint.textContent = "ready the moment this ends";
    }
  };
  // a click, a scroll, a drag: all of it stops here, unless it is on the window's own buttons
  const points = (e) => {
    if (e.target && e.target.closest && e.target.closest(".winbtns")) return;
    e.stopImmediatePropagation();
    if (e.cancelable) e.preventDefault();
  };
  const focus = (e) => {
    if (e.target !== el && !(e.target && e.target.closest && e.target.closest(".winbtns"))) el.focus({ preventScroll: true });
  };
  const KEYS = ["keydown", "keyup", "keypress"];
  const POINTS = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "wheel", "touchstart", "touchmove", "dragstart"];
  const start = () => {
    for (const t of KEYS) window.addEventListener(t, keys, true);
    for (const t of POINTS) window.addEventListener(t, points, { capture: true, passive: false });
    document.addEventListener("focusin", focus, true);
    el.focus({ preventScroll: true });

    // the show: the board it came from breaks up, and ash keeps falling for as long as it lasts
    if (!still) {
      // the show is extra: if any of it fails, the screen and its count carry on without it
      const fall = () => {
        try {
          ash(el, { count: 34 });
        } catch (e) {
          /* no ash */
        }
      };
      try {
        if (from && from.isConnected) shards(from, token("--alert", "#ff8a8a"), { count: 46, speed: 460 });
      } catch (e) {
        /* no shards */
      }
      timers.push(setTimeout(fall, 200));
      for (let t = 1700; t < ms - 1200; t += 1500) timers.push(setTimeout(fall, t));
    }
    lines.forEach((_, i) => timers.push(setTimeout(() => !gone && onLine && onLine(i), 850 + i * step)));

    const tick = (now) => {
      if (gone) return;
      const left = Math.max(0, ms - (now - born));
      bar.style.transform = `scaleX(${(left / ms).toFixed(4)})`;
      const secs = Math.max(1, Math.ceil(left / 1000));
      if (secs !== shown) {
        shown = secs;
        count.textContent = String(secs);
        if (!still) flash(count, "vs-loss-tick", 220);
        if (onSecond) onSecond(secs);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  };

  const handle = {
    close() {
      if (gone) return;
      gone = true;
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
      for (const t of KEYS) window.removeEventListener(t, keys, true);
      for (const t of POINTS) window.removeEventListener(t, points, { capture: true });
      document.removeEventListener("focusin", focus, true);
      document.documentElement.classList.remove("vs-held");
      for (const x of under) x.inert = false;
      if (before && before.isConnected && before !== document.body && typeof before.focus === "function") before.focus({ preventScroll: true });
      el.classList.add("is-leaving");
      setTimeout(() => el.remove(), 220);
    },
    setQueued(on) {
      queued = !!on;
      hint.textContent = queued ? "ready the moment this ends" : canReady ? READY : "";
    },
  };
  try {
    start();
  } catch (e) {
    // half a screen would shut the page off for good: take all of it down again and let the caller cope
    handle.close();
    throw e;
  }
  return handle;
}
