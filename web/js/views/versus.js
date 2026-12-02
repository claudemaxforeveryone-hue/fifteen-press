// 1v1: two players, one room code, the same scramble, a running score.
// The two apps talk straight to each other over WebRTC. The public PeerJS broker only introduces them,
// so there is no server of ours, no account and nothing stored anywhere but this device.
// Around the race: a friends list with one press challenges, engine opponents, two ratings and the race log.
// A round is one of three kinds (versus-modes.js): a plain race, a race with grief, or the shortest solution on the clock.
import { h, clear, toast, seg, copyText, confirmAction, relDate } from "../ui.js";
import { Game } from "../game.js";
import { BoardView } from "../board-view.js";
import { fmtTime } from "../stats.js";
import { lineChart } from "../charts.js";
import * as audio from "../audio.js";
import * as D from "../versus-data.js";
import { BOTS, nearestBot, typicalMs, planRace, BotRun, planOptimal } from "../versus-bots.js";
import { Presence, loadPeer, brokerOptions } from "../versus-friends.js";
import { notice, confetti, countTo, fireworks, shards, streak, ring, flash, letters, versusCard, toneOf } from "../versus-fx.js";
import * as M from "../versus-modes.js";
import { run as engineRun, cancel as engineCancel, usingWorkers } from "../engine-client.js";
import { motion, replay } from "../motion.js";

const E = window.FifteenEngine;

// the link a friend can open in any browser (the desktop app has no web address of its own)
const INVITE_BASE = "https://claudemaxforeveryone-hue.github.io/fifteen-press/";
const ID_PREFIX = "fifteen-press-1v1-";
const CODE_LEN = 5;
const PROTOCOL = 4; // 1 = 5.7.0: no room options, no ratings. 2 = 5.8.0: countdown of 3 or 5 s only. 3 = 5.8.1: 3x3 to 5x5 races only
const CHATTER = new Set(["hb", "p", "ack", "ping", "pong"]); // fine to lose one of these
const RESEND = 600; // an unconfirmed message goes out again after this long
const BEAT = 2000; // each side says "still here" this often
const SILENCE = 12000; // and gives up on a line that has been quiet this long
const LEGACY_ROOM = Object.assign({ to: 0, lead: 3, peek: false, rated: false }, D.V4_OFF);
const OPT_LANE = "versus-opt";
const BOT_LANE = "versus"; // where versus-bots.js plans the big boards // the solver job that finds the true shortest length of an optimal round

const makeCode = () => D.randomCode(CODE_LEN);

// one id per tab, kept across a reload, so a friend who drops can take their seat back
function clientId() {
  try {
    let id = sessionStorage.getItem("fifteen.versus.cid");
    if (!id) {
      id = makeCode() + makeCode();
      sessionStorage.setItem("fifteen.versus.cid", id);
    }
    return id;
  } catch (e) {
    return (clientId.temp = clientId.temp || makeCode() + makeCode());
  }
}

const KEYMAP = {
  tile: { ArrowLeft: 3, ArrowRight: 2, ArrowUp: 1, ArrowDown: 0, a: 3, d: 2, w: 1, s: 0 },
  blank: { ArrowLeft: 2, ArrowRight: 3, ArrowUp: 0, ArrowDown: 1, a: 2, d: 3, w: 0, s: 1 },
};

function cleanCode(text) {
  // a pasted invite link works as well as the bare code
  const m = /versus\/([A-Za-z0-9]+)/.exec(String(text || ""));
  return (m ? m[1] : String(text || ""))
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 12);
}
function isBoard(b, N) {
  if (!Array.isArray(b) || b.length !== N * N) return false;
  const seen = new Set(b);
  if (seen.size !== b.length) return false;
  for (let i = 0; i < b.length; i++) if (!seen.has(i)) return false;
  return true;
}
const cleanName = D.cleanName;
const signed = (n) => (n > 0 ? "+" + n : String(n));
const about = (ms) => (ms < 10000 ? (ms / 1000).toFixed(1) : String(Math.round(ms / 1000))) + " s";
const span = (s) => (s < 60 ? `${s} s` : `${s / 60} min`);
const roomWords = (room) => {
  const parts = [`${room.N}x${room.N}`];
  if (room.mode !== "race") parts.push(M.MODE_NAMES[room.mode].toLowerCase());
  parts.push(room.to ? `first to ${room.to}` : "single rounds");
  parts.push(room.peek ? `${room.lead} s inspection` : `${room.lead} s countdown, board hidden`);
  if (room.mode === "opt") parts.push(`${span(room.limit)} to find it`);
  else {
    if (room.blind) parts.push("numbers hidden");
    if (room.cap) parts.push(`${span(room.cap)} limit`);
  }
  parts.push(room.rated ? "rated" : "not rated");
  return parts.join(" · ");
};
// the short form a challenge is announced with
const challengeWords = (room) => [`${room.N}x${room.N}`, room.mode !== "race" ? M.MODE_NAMES[room.mode].toLowerCase() : "", room.to ? `first to ${room.to}` : "", room.rated ? "rated" : ""].filter(Boolean).join(", ");

function toggle(label, value, onChange, hint, disabled) {
  const cb = h("input", { type: "checkbox", checked: !!value, disabled: !!disabled });
  cb.addEventListener("change", () => onChange(cb.checked));
  // a mouse click should not leave the box holding the keyboard: Space is "ready" in a room
  cb.addEventListener("click", (e) => {
    if (e.detail > 0) cb.blur();
  });
  return h("label", { class: "switch-row" }, cb, h("span", { class: "switch-text" }, label, hint ? h("small", null, hint) : null));
}

export class VersusView {
  constructor(root, ctx) {
    this.root = root;
    this.ctx = ctx;
    this.store = ctx.store;
    this.data = D.load();
    this.phase = "lobby"; // lobby | opening | waiting | idle | countdown | racing
    this.tab = "friends"; // friends | engines | stats | options
    this.statsOf = "all";
    this.role = null; // host | guest
    this.code = "";
    this.peer = null;
    this.conn = null;
    this.bot = null; // the engine in the other seat, when there is one
    this.room = D.cleanRoom(this.data.room);
    this.myName = "";
    this.oppName = "";
    this.oppFc = "";
    this.oppElo = null;
    this.oppV = PROTOCOL;
    this.score = { me: 0, opp: 0 };
    this.rounds = [];
    this.round = null;
    this.matchOver = null;
    this.readyMe = false;
    this.readyOpp = false;
    this.rtt = 0;
    this.note = "";
    this.raf = 0;
    this.timers = new Set();
    this.asks = new Map(); // friend code -> the open challenge notice from them
    this.presence = new Presence({
      name: () => this.myName || this.defaultName(),
      elo: () => this.data.elo.friends,
      onChange: () => this.friendsChanged(),
      onChallenge: (c) => this.incomingChallenge(c),
      onAnswer: (a) => this.challengeAnswered(a),
      onAdded: (a) => this.addedBy(a),
    });
    // with friends saved, be reachable from the moment the app opens, whatever page is showing
    if (this.data.friends.length) setTimeout(() => this.presence.start(), 1500);
    window.addEventListener("beforeunload", () => {
      this.teardown(true);
      this.presence.stop();
    });
    // a mouse click should not leave a button holding the keyboard: Space is "ready" here
    root.addEventListener("click", (e) => {
      const b = e.target.closest && e.target.closest("button");
      if (b && e.detail > 0) b.blur();
    });
    this.render();
  }

  get s() {
    return this.store.settings;
  }
  get N() {
    return this.room.N;
  }
  set N(n) {
    this.room.N = n;
  }
  get prefs() {
    return this.data.prefs;
  }
  // the options in force: a friend still on 5.7.0 only knows single rounds with a 3 second countdown
  get rules() {
    if (this.role !== "host" || this.bot || this.oppV >= PROTOCOL) return this.room;
    // 5.8 only knows plain races on 3x3 to 5x5: everything newer is switched off for it
    const room = D.oldRoom(this.room);
    if (this.oppV < 2) return Object.assign(room, LEGACY_ROOM);
    // 5.8.0 counts down 3 s for any length it does not know, so it is never sent a longer one
    if (this.oppV < 3 && !D.LEADS_OLD.includes(room.lead)) room.lead = 5;
    return room;
  }
  get mode() {
    return this.rules.mode;
  }
  sfx(name, ...args) {
    if (this.prefs.sounds) audio[name](...args);
  }

  /* ---------- router hooks ---------- */

  show(params) {
    const p = String(params || "");
    this.presence.retry();
    if (/^add\//i.test(p)) {
      const fc = D.cleanFriendCode("versus/" + p);
      history.replaceState(null, "", "#versus");
      this.tab = "friends";
      if (fc) this.addFriendCode(fc);
      else toast("That friend link does not look right.");
      if (this.phase === "lobby") this.render();
      return;
    }
    const code = cleanCode(p);
    if (code && this.phase === "lobby") {
      this.pendingCode = code;
      this.tab = "friends";
      this.render();
      this.join(code);
    } else if (!this.root.childElementCount || this.phase === "lobby") this.render();
  }

  hide() {
    /* a room stays open while you look at another page */
  }

  onStore(e) {
    if (e.type !== "settings" && e.type !== "all") return;
    if (this.view) this.view.setColoring(this.s.coloring);
    if (this.oppView) this.oppView.setColoring(this.s.coloring);
  }

  /* ---------- small helpers ---------- */

  later(fn, ms) {
    const id = setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.add(id);
    return id;
  }
  clearTimers() {
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
    cancelAnimationFrame(this.raf);
  }
  // Everything but the chatter (heartbeats, live board updates) is numbered, acknowledged and sent again until
  // the other side confirms it. A message sent in the first instant of a connection can go missing otherwise.
  send(msg) {
    const conn = this.conn;
    if (!conn || !conn.open) return;
    if (conn.bot) return conn.send(msg);
    if (!CHATTER.has(msg.t)) {
      const link = conn.fifteen || (conn.fifteen = { seq: 0, unacked: new Map(), seen: new Set() });
      msg.q = ++link.seq;
      link.unacked.set(msg.q, { msg, at: performance.now() });
    }
    this.raw(conn, msg);
  }
  raw(conn, msg) {
    try {
      conn.send(msg);
    } catch (e) {
      /* the close event follows */
    }
  }
  resend() {
    const conn = this.conn;
    if (!conn || !conn.open || !conn.fifteen) return;
    const now = performance.now();
    for (const item of conn.fifteen.unacked.values())
      if (now - item.at > RESEND) {
        item.at = now;
        this.raw(conn, item.msg);
      }
  }
  defaultName() {
    let saved = "";
    try {
      saved = localStorage.getItem("fifteen.versus.name") || "";
    } catch (e) {
      /* no storage */
    }
    const p = this.store.profile && this.store.profile();
    return cleanName(saved || (p && p.name) || "Player") || "Player";
  }
  readName() {
    const typed = this.nameInput ? cleanName(this.nameInput.value) : "";
    const before = this.myName;
    this.myName = typed || this.myName || this.defaultName();
    try {
      localStorage.setItem("fifteen.versus.name", this.myName);
    } catch (e) {
      /* no storage */
    }
    if (before && before !== this.myName) this.presence.announce();
  }
  inviteLink() {
    return INVITE_BASE + "#versus/" + this.code;
  }
  friendLink() {
    return INVITE_BASE + "#versus/add/" + this.data.fc;
  }
  saveRoom() {
    this.data.room = Object.assign({}, this.room);
    D.save();
  }
  resetSeat() {
    this.role = null;
    this.bot = null;
    this.oppName = "";
    this.oppCid = "";
    this.oppFc = "";
    this.oppElo = null;
    this.oppV = PROTOCOL;
    this.score = { me: 0, opp: 0 };
    this.rounds = [];
    this.matchOver = null;
    this.readyMe = this.readyOpp = false;
    this.pendingChallenge = "";
    // a guest sat under the host's options: back to my own
    this.room = D.cleanRoom(this.data.room);
  }

  /* ---------- lobby ---------- */

  render() {
    if (this.phase === "lobby" || this.phase === "opening") this.renderLobby();
    else this.renderRoom();
  }

  renderLobby() {
    clear(this.root);
    this.view = this.oppView = null;
    this.friendsEl = null;
    const d = this.data;
    const rating = (label, value) => h("div", { class: "stat vs-rating" }, h("div", { class: "label" }, label), h("div", { class: "figure tnum" }, value));
    this.tabBody = h("div", { class: "vs-tab" });
    this.root.append(
      h(
        "div",
        { class: "vs-lobby" },
        h(
          "div",
          { class: "page-head" },
          h("div", null, h("div", { class: "label" }, "1v1"), h("h1", { class: "sub-title" }, "Race on the same scramble")),
          h("div", { class: "vs-ratings" }, rating("rating vs friends", d.elo.friends), rating("rating vs engines", d.elo.engine)),
        ),
        h(
          "div",
          { class: "tabs vs-tabs" },
          seg(
            [
              { value: "friends", label: "Friends" },
              { value: "engines", label: "Engines" },
              { value: "stats", label: "Stats" },
              { value: "options", label: "Options" },
            ],
            this.tab,
            (t) => {
              this.tab = t;
              this.renderTab();
            },
            "1v1 sections",
          ),
        ),
        this.tabBody,
      ),
    );
    this.renderTab();
  }

  renderTab() {
    const body = clear(this.tabBody);
    this.friendsEl = null;
    this.lobbyNote = null;
    this.nameInput = null;
    this.codeInput = null;
    if (this.tab === "engines") this.renderEngines(body);
    else if (this.tab === "stats") this.renderStats(body);
    else if (this.tab === "options") this.renderOptions(body);
    else this.renderFriendsTab(body);
  }

  nameField() {
    this.nameInput = h("input", {
      type: "text",
      maxlength: 20,
      value: this.myName || this.defaultName(),
      "aria-label": "Your name",
      autocomplete: "off",
      spellcheck: false,
      onchange: () => this.readName(),
    });
    return h("label", { class: "field vs-field" }, h("span", null, "your name"), this.nameInput);
  }

  sizeSeg() {
    const sizes = this.room.mode === "opt" ? D.OPT_SIZES : D.SIZES;
    return seg(
      sizes.map((n) => ({ value: n, label: `${n}x${n}` })),
      this.N,
      (n) => {
        this.N = n;
        this.saveRoom();
        if (this.tab === "engines" && this.phase === "lobby") this.renderTab();
      },
      "Board size",
    );
  }

  // the kind of round, picked in the lobby before a room exists (and in the room after)
  modeSeg() {
    return seg(
      D.MODES.map((m) => ({ value: m, label: M.MODE_NAMES[m], title: M.MODE_NOTES[m] })),
      this.room.mode,
      (m) => {
        this.room = D.cleanRoom(Object.assign({}, this.room, { mode: m }));
        this.saveRoom();
        if (this.phase === "lobby") this.renderTab();
      },
      "Kind of round",
    );
  }

  renderFriendsTab(body) {
    const busy = this.phase === "opening";
    this.codeInput = h("input", {
      type: "text",
      class: "vs-code-input",
      maxlength: 80,
      placeholder: "room code",
      value: this.pendingCode || "",
      "aria-label": "Room code",
      autocomplete: "off",
      spellcheck: false,
      onkeydown: (e) => {
        if (e.key === "Enter") this.join(this.codeInput.value);
      },
    });
    this.friendInput = h("input", {
      type: "text",
      class: "vs-code-input",
      maxlength: 120,
      placeholder: "friend code",
      "aria-label": "A friend's code or friend link",
      autocomplete: "off",
      spellcheck: false,
      onkeydown: (e) => {
        if (e.key === "Enter") this.addFriendTyped();
      },
    });
    this.friendsEl = h("div", { class: "vs-friends" });
    body.append(
      h("p", { class: "hint-text vs-lede" }, "One of you makes a room and sends the code, or challenges a friend from the list. You both get the same scramble after the countdown."),
      this.nameField(),
      h(
        "div",
        { class: "vs-choices" },
        h(
          "div",
          { class: "vs-choice" },
          h("div", { class: "label" }, "start a room"),
          h("div", { class: "row" }, this.modeSeg()),
          h("p", { class: "hint-text vs-modenote" }, M.MODE_NOTES[this.room.mode]),
          h("div", { class: "row" }, this.sizeSeg()),
          h("div", { class: "row" }, h("button", { class: "btn btn--primary", type: "button", disabled: busy, onclick: () => this.host() }, "Create room")),
        ),
        h(
          "div",
          { class: "vs-choice" },
          h("div", { class: "label" }, "join a friend"),
          h("div", { class: "row" }, this.codeInput),
          h("div", { class: "row" }, h("button", { class: "btn", type: "button", disabled: busy, onclick: () => this.join(this.codeInput.value) }, "Join")),
        ),
      ),
      (this.lobbyNote = h("p", { class: "vs-note", role: "status" }, this.note || (busy ? "Connecting…" : ""))),
      h(
        "div",
        { class: "vs-section" },
        h("div", { class: "label" }, "friends"),
        this.friendsEl,
        h(
          "div",
          { class: "vs-addfriend" },
          h(
            "div",
            { class: "vs-mycode" },
            h("span", { class: "label" }, "your friend code"),
            h("button", { class: "vs-codechip", type: "button", title: "copy your friend link", onclick: () => this.copyFriendLink() }, this.data.fc),
            h("button", { class: "btn btn--ghost btn--small", type: "button", onclick: () => this.copyFriendLink() }, "Copy friend link"),
          ),
          h("div", { class: "row" }, this.friendInput, h("button", { class: "btn btn--small", type: "button", onclick: () => this.addFriendTyped() }, "Add friend")),
        ),
      ),
    );
    this.renderFriends();
  }

  renderFriends() {
    const el = this.friendsEl;
    if (!el || !el.isConnected) return;
    clear(el);
    const d = this.data;
    const p = this.presence;
    const busy = this.phase !== "lobby" && this.phase !== "waiting";
    if (!d.friends.length) {
      el.append(h("p", { class: "hint-text" }, "Nobody yet. Send a friend your friend link, type their code below, or race someone with a room code and press Add friend in the room."));
    } else {
      const heads = new Map(D.rivals(d.log.filter((x) => x.k === "f")).map((r) => [r.id, r]));
      el.append(
        h(
          "table",
          { class: "ledger vs-friendlist" },
          h(
            "tbody",
            null,
            d.friends.map((f) => {
              const on = p.online(f.fc);
              const rec = heads.get(f.fc);
              return h(
                "tr",
                { "data-fc": f.fc },
                h("td", { class: "vs-friend-name" }, h("span", { class: "vs-dot", "data-on": on ? "1" : null, title: on ? "online" : "offline" }), f.name || f.fc),
                h("td", { class: "tnum vs-friend-elo" }, f.elo != null ? f.elo : ""),
                h("td", { class: "tnum vs-friend-rec" }, rec ? `${rec.w} won, ${rec.l} lost` : ""),
                h(
                  "td",
                  { class: "vs-friend-act" },
                  on
                    ? h("button", { class: "btn btn--small btn--primary", type: "button", disabled: busy, onclick: () => this.challengeFriend(f.fc) }, "Challenge")
                    : h("span", { class: "hint-text" }, "offline"),
                  h("button", { class: "btn btn--ghost btn--small", type: "button", onclick: () => this.removeFriendAsk(f) }, "Remove"),
                ),
              );
            }),
          ),
        ),
      );
    }
    let state = "";
    if (!this.prefs.online) state = "You are hidden: friends cannot see you or challenge you. Change it under Options.";
    else if (p.state === "elsewhere") state = "Your friend code is already online in another window of Fifteen Press, so challenges arrive there.";
    else if (p.state === "failed") state = "Could not reach the friends service. Room codes still work.";
    if (state) el.append(h("p", { class: "hint-text vs-presence" }, state));
  }

  friendsChanged() {
    if (this.phase === "lobby" || this.phase === "opening") this.renderFriends();
    else if (this.phase === "waiting") this.refresh();
  }

  renderEngines(body) {
    const mine = this.data.elo.engine;
    const level = nearestBot(mine);
    const heads = new Map(D.rivals(this.data.log.filter((x) => x.k === "e")).map((r) => [r.id, r]));
    const opt = this.room.mode === "opt";
    const rated = D.rateable(this.room);
    body.append(
      h("p", { class: "hint-text vs-lede" }, "The app's own solver, played at set speeds. Always here, no connection needed. Your engine rating moves the way it would against people: a win over a weaker engine pays little, a win over a stronger one pays a lot. Only plain races are rated."),
      h("div", { class: "row vs-enginebar" }, h("span", { class: "label" }, "kind"), this.modeSeg()),
      h("p", { class: "hint-text vs-modenote" }, M.MODE_NOTES[this.room.mode]),
      h("div", { class: "row vs-enginebar" }, h("span", { class: "label" }, "board"), this.sizeSeg()),
      h(
        "table",
        { class: "ledger vs-ladder" },
        h(
          "thead",
          null,
          h("tr", null, h("th", null, "engine"), h("th", { class: "tnum" }, "rating"), h("th", { class: "tnum" }, `about, ${this.N}x${this.N}`), h("th", { class: "tnum" }, "you"), h("th", { class: "tnum" }, "win / loss"), h("th", null, "")),
        ),
        h(
          "tbody",
          null,
          BOTS.map((b) => {
            const rec = heads.get(b.id);
            return h(
              "tr",
              { class: b === level ? "is-me" : null, "data-bot": b.id },
              h("td", null, b.name, b === level ? h("span", { class: "tag tag--spot vs-level" }, "your level") : null),
              h("td", { class: "tnum" }, b.elo),
              h("td", { class: "tnum" }, opt ? `${M.botTypical(b, this.N)} moves` : about(typicalMs(b, this.N))),
              h("td", { class: "tnum" }, rec ? `${rec.w} to ${rec.l}` : ""),
              h("td", { class: "tnum" }, rated ? `${signed(D.eloDelta(mine, b.elo, 1))} / ${signed(D.eloDelta(mine, b.elo, 0))}` : "not rated"),
              h("td", { class: "vs-friend-act" }, h("button", { class: "btn btn--small" + (b === level ? " btn--primary" : ""), type: "button", onclick: () => this.raceBot(b) }, "Race")),
            );
          }),
        ),
      ),
    );
  }

  renderStats(body) {
    const d = this.data;
    const rows = d.log.filter((x) => this.statsOf === "all" || (this.statsOf === "friends" ? x.k === "f" : x.k === "e"));
    const t = D.tally(rows);
    const fact = (label, value) => h("tr", null, h("td", null, label), h("td", { class: "tnum" }, value));
    const chartEl = h("div", { class: "vs-chart" });
    const head = h(
      "div",
      { class: "row vs-statsbar" },
      seg(
        [
          { value: "all", label: "All" },
          { value: "friends", label: "Friends" },
          { value: "engines", label: "Engines" },
        ],
        this.statsOf,
        (v) => {
          this.statsOf = v;
          this.renderTab();
        },
        "Which races",
      ),
    );
    body.append(head);
    if (!d.log.length) {
      body.append(h("p", { class: "hint-text" }, "No races yet. Every round against a friend or an engine lands here: results, times, both ratings and who you have beaten."));
      return;
    }
    const bySize = D.SIZES.map((N) => ({ N, t: D.tally(rows.filter((x) => x.N === N)) })).filter((x) => x.t.n);
    const rivals = D.rivals(rows).slice(0, 14);
    const recent = rows.slice(-14).reverse();
    const resultWord = { w: "won", l: "lost", d: "draw" };
    // an optimal round has lengths where a race has times
    const mine = (x) => (x.md === "o" ? (x.m ? `${x.m} moves` : "no solution") : x.ms ? fmtTime(x.ms) : "no time");
    const theirs = (x) => (x.md === "o" ? (x.om ? `${x.om} moves` : "no solution") : x.oms ? fmtTime(x.oms) : "no time");
    const byMode = D.MODES.map((m) => ({ m, t: D.tally(rows.filter((x) => D.modeOf(x) === m)) })).filter((x) => x.t.n);
    const ot = D.optTally(rows);
    body.append(
      h(
        "div",
        { class: "cols vs-statcols" },
        h(
          "div",
          { class: "stat-block" },
          h("div", { class: "label" }, "ratings"),
          h(
            "table",
            { class: "ledger ledger--facts" },
            h(
              "tbody",
              null,
              fact("against friends", `${d.elo.friends} (peak ${d.peak.friends})`),
              fact("against engines", `${d.elo.engine} (peak ${d.peak.engine})`),
              fact("matches won", `${d.matches.w} of ${d.matches.w + d.matches.l}`),
            ),
          ),
          chartEl,
        ),
        h(
          "div",
          { class: "stat-block" },
          h("div", { class: "label" }, "rounds"),
          h(
            "table",
            { class: "ledger ledger--facts" },
            h(
              "tbody",
              null,
              fact("raced", t.n),
              fact("won, lost, drawn", `${t.w}, ${t.l}, ${t.d}`),
              fact("win rate", t.n ? Math.round(t.rate * 100) + "%" : ""),
              fact("winning streak now", t.streak),
              fact("longest winning streak", t.bestStreak),
              fact("fastest race solve", t.best ? fmtTime(t.best) : ""),
              fact("turns per second", t.tps ? t.tps.toFixed(1) : ""),
            ),
          ),
        ),
      ),
      bySize.length
        ? h(
            "div",
            { class: "vs-section" },
            h("div", { class: "label" }, "by board"),
            h(
              "table",
              { class: "ledger" },
              h("thead", null, h("tr", null, h("th", null, "board"), h("th", { class: "tnum" }, "rounds"), h("th", { class: "tnum" }, "won"), h("th", { class: "tnum" }, "best"), h("th", { class: "tnum" }, "median"), h("th", { class: "tnum" }, "tps"))),
              h(
                "tbody",
                null,
                bySize.map((x) =>
                  h(
                    "tr",
                    null,
                    h("td", null, `${x.N}x${x.N}`),
                    h("td", { class: "tnum" }, x.t.n),
                    h("td", { class: "tnum" }, Math.round(x.t.rate * 100) + "%"),
                    h("td", { class: "tnum" }, x.t.best ? fmtTime(x.t.best) : ""),
                    h("td", { class: "tnum" }, x.t.median ? fmtTime(x.t.median) : ""),
                    h("td", { class: "tnum" }, x.t.tps ? x.t.tps.toFixed(1) : ""),
                  ),
                ),
              ),
            ),
          )
        : null,
      byMode.length > 1 || (byMode.length && byMode[0].m !== "race")
        ? h(
            "div",
            { class: "vs-section" },
            h("div", { class: "label" }, "by kind of round"),
            h(
              "table",
              { class: "ledger" },
              h("thead", null, h("tr", null, h("th", null, "kind"), h("th", { class: "tnum" }, "rounds"), h("th", { class: "tnum" }, "won"), h("th", { class: "tnum" }, "lost"), h("th", { class: "tnum" }, "win rate"))),
              h(
                "tbody",
                null,
                byMode.map((x) => h("tr", null, h("td", null, M.MODE_NAMES[x.m].toLowerCase()), h("td", { class: "tnum" }, x.t.n), h("td", { class: "tnum" }, x.t.w), h("td", { class: "tnum" }, x.t.l), h("td", { class: "tnum" }, Math.round(x.t.rate * 100) + "%"))),
              ),
            ),
            ot.known ? h("p", { class: "hint-text vs-presence" }, `Optimal rounds: ${ot.mean.toFixed(1)} moves over the shortest on average, closest ${ot.best <= 0 ? "dead on" : ot.best + " over"}${ot.perfect ? `, ${ot.perfect} found exactly` : ""}.`) : null,
          )
        : null,
      rivals.length
        ? h(
            "div",
            { class: "vs-section" },
            h("div", { class: "label" }, "head to head"),
            h(
              "table",
              { class: "ledger" },
              h("thead", null, h("tr", null, h("th", null, "against"), h("th", { class: "tnum" }, "won"), h("th", { class: "tnum" }, "lost"), h("th", { class: "tnum" }, "drawn"), h("th", { class: "tnum" }, "your best"), h("th", { class: "tnum" }, "last"))),
              h(
                "tbody",
                null,
                rivals.map((r) =>
                  h(
                    "tr",
                    null,
                    h("td", null, r.name, r.kind === "e" ? h("span", { class: "tag vs-level" }, "engine") : null),
                    h("td", { class: "tnum" }, r.w),
                    h("td", { class: "tnum" }, r.l),
                    h("td", { class: "tnum" }, r.d),
                    h("td", { class: "tnum" }, r.best ? fmtTime(r.best) : ""),
                    h("td", { class: "tnum" }, relDate(r.last)),
                  ),
                ),
              ),
            ),
          )
        : null,
      h(
        "div",
        { class: "vs-section" },
        h("div", { class: "label" }, "latest rounds"),
        h(
          "table",
          { class: "ledger" },
          h("thead", null, h("tr", null, h("th", null, "against"), h("th", null, "board"), h("th", { class: "tnum" }, "you"), h("th", { class: "tnum" }, "them"), h("th", null, "result"), h("th", { class: "tnum" }, "rating"))),
          h(
            "tbody",
            null,
            recent.map((x) =>
              h(
                "tr",
                null,
                h("td", null, x.o),
                h("td", null, `${x.N}x${x.N}`, x.md ? h("span", { class: "tag vs-level" }, M.MODE_NAMES[D.modeOf(x)].toLowerCase()) : null),
                h("td", { class: "tnum" + (x.r === "w" ? " is-win" : "") }, mine(x)),
                h("td", { class: "tnum" + (x.r === "l" ? " is-win" : "") }, theirs(x)),
                h("td", null, resultWord[x.r] || ""),
                h("td", { class: "tnum" }, x.e != null ? `${x.e} (${signed(x.d)})` : "not rated"),
              ),
            ),
          ),
        ),
      ),
      h(
        "div",
        { class: "row vs-section" },
        h(
          "button",
          {
            class: "btn btn--ghost btn--small",
            type: "button",
            onclick: () =>
              confirmAction("Clear every 1v1 result and set both ratings back to 1000? Friends stay.", "Clear 1v1 stats", () => {
                D.clearStats();
                this.presence.announce();
                this.render();
              }),
          },
          "Clear 1v1 stats",
        ),
      ),
    );
    // rating after each rated round, one line per kind
    const series = [];
    const line = (k, name, color) => {
      const pts = d.log.filter((x) => x.k === k && x.e != null).map((x, i) => ({ x: i + 1, y: x.e }));
      if (pts.length > 1) series.push({ name, color, points: [{ x: 0, y: D.START_ELO }, ...pts] });
    };
    if (this.statsOf !== "engines") line("f", "friends", "var(--chart-a)");
    if (this.statsOf !== "friends") line("e", "engines", "var(--chart-b)");
    if (series.length) {
      const ys = series.flatMap((s) => s.points.map((pt) => pt.y));
      lineChart(chartEl, series, { height: 180, yMin: Math.floor((Math.min(...ys) - 20) / 50) * 50, yMax: Math.ceil((Math.max(...ys) + 20) / 50) * 50, xLabel: "rated rounds", xFmt: (v) => (Number.isInteger(v) ? String(v) : ""), title: "Rating after each rated round" });
      if (series.length > 1) chartEl.append(h("p", { class: "hint-text vs-chartkey" }, h("span", { style: { color: "var(--chart-a)" } }, "friends"), " and ", h("span", { style: { color: "var(--chart-b)" } }, "engines")));
    }
  }

  renderOptions(body) {
    const set = (key) => (on) => {
      this.prefs[key] = on;
      D.save();
      if (key === "online") {
        if (on) this.presence.start();
        else this.presence.stop();
      }
    };
    body.append(
      this.nameField(),
      h(
        "div",
        { class: "vs-options" },
        toggle("Race sounds", this.prefs.sounds, set("sounds"), "The countdown, a win, a loss, a friend arriving, a challenge. Tile clicks and volume follow Settings."),
        toggle("Animations", this.prefs.fx, set("fx"), "The card that opens a match, griefs flying across, paper for a round and fireworks for a match. Stays off when motion is reduced."),
        toggle("Show me online to friends", this.prefs.online, set("online"), "While the app is open, people who have your friend code can see you are here and challenge you. Off: room codes and engines still work."),
      ),
      h("p", { class: "hint-text vs-lede" }, "The kind of round, board size, match length, countdown and the extras (head start, time limit, hidden numbers, rated) are set by whoever makes the room, in the room itself. They are remembered for next time."),
    );
  }

  setNote(text) {
    this.note = text || "";
    if (this.lobbyNote && (this.phase === "lobby" || this.phase === "opening")) this.lobbyNote.textContent = this.note || (this.phase === "opening" ? "Connecting…" : "");
    if (this.statusEl && this.phase !== "lobby" && this.phase !== "opening") this.refresh();
  }

  /* ---------- friends ---------- */

  copyFriendLink() {
    copyText(`Add me on Fifteen Press 1v1: ${this.friendLink()} (friend code ${this.data.fc})`).then((ok) => toast(ok ? "Friend link copied. Send it to a friend." : "Could not copy. Your friend code is " + this.data.fc));
  }

  addFriendTyped() {
    const fc = D.cleanFriendCode(this.friendInput ? this.friendInput.value : "");
    if (!fc) return toast("A friend code is 8 letters and numbers. A friend link works too.");
    if (this.friendInput) this.friendInput.value = "";
    this.addFriendCode(fc);
  }

  addFriendCode(fc, name) {
    if (fc === this.data.fc) return toast("That is your own friend code.");
    const had = D.friend(fc);
    const f = D.addFriend(fc, name);
    if (!f) return toast(`The friends list is full (${D.MAX_FRIENDS}).`);
    if (!had) toast(name ? `${name} is on your friends list.` : "Added. Their name shows up once they are online.");
    this.presence.ask(fc);
    this.presence.retry().then(() => this.presence.probe(true));
    this.friendsChanged();
    if (this.statusEl) this.refresh();
  }

  removeFriendAsk(f) {
    confirmAction(`Remove ${f.name || f.fc} from your friends?`, "Remove", () => {
      D.removeFriend(f.fc);
      this.friendsChanged();
    });
  }

  // somebody who has my code added me
  addedBy({ fc, name }) {
    notice({
      title: `${name} added you as a friend`,
      text: "Add them back to challenge each other with one press.",
      actions: [
        { label: "Add back", primary: true, run: () => this.addFriendCode(fc, name) },
        { label: "Not now" },
      ],
    });
    this.sfx("knock");
  }

  challengeFriend(fc) {
    const f = D.friend(fc);
    if (!f) return;
    if (this.phase === "waiting" && this.role === "host") {
      this.pendingChallenge = fc;
      return this.sendChallenge();
    }
    if (this.phase !== "lobby") return;
    this.pendingChallenge = fc;
    this.host();
  }

  sendChallenge() {
    const fc = this.pendingChallenge;
    const f = fc && D.friend(fc);
    if (!f || this.phase !== "waiting" || this.role !== "host") return;
    const name = f.name || "your friend";
    if (this.presence.challenge(fc, this.code, this.room)) this.setNote(`Challenge sent to ${name}. The race starts when you are both ready.`);
    else this.setNote(`${name} is not online right now. Send them the code or the link instead.`);
  }

  challengeAnswered({ fc, name, answer }) {
    if (fc !== this.pendingChallenge || this.phase !== "waiting") return;
    this.setNote(answer === "busy" ? `${name} is in the middle of a race. Try again in a minute.` : `${name} said not now.`);
  }

  incomingChallenge({ fc, name, code, room, known }) {
    if (this.phase === "countdown" || this.phase === "racing" || this.phase === "opening") return this.presence.answer(fc, "busy");
    const old = this.asks.get(fc);
    if (old) old();
    const words = `${challengeWords(room)}${known ? "" : ". Not on your friends list."}`;
    const close = notice({
      title: `${name} wants to race`,
      text: words,
      ms: 45000,
      actions: [
        {
          label: "Accept",
          primary: true,
          run: () => {
            this.asks.delete(fc);
            this.acceptChallenge(code);
          },
        },
        {
          label: "Not now",
          run: () => {
            this.asks.delete(fc);
            this.presence.answer(fc, "no");
          },
        },
      ],
    });
    this.asks.set(fc, close);
    this.sfx("ring");
  }

  acceptChallenge(code) {
    if (this.phase !== "lobby") this.leave();
    this.pendingCode = code;
    this.tab = "friends";
    if (location.hash !== "#versus/" + code) location.hash = "#versus/" + code;
    else this.show(code);
  }

  /* ---------- connecting ---------- */

  async host() {
    if (this.phase !== "lobby") return;
    this.readName();
    this.role = "host";
    this.bot = null;
    this.phase = "opening";
    this.note = "";
    this.render();
    try {
      await loadPeer();
    } catch (e) {
      return this.fail("Could not load the connection code. Check your internet and try again.");
    }
    this.openHostPeer(0);
  }

  openHostPeer(tries) {
    this.code = makeCode();
    const peer = new window.Peer(ID_PREFIX + this.code, brokerOptions());
    this.peer = peer;
    peer.on("open", () => {
      if (this.peer !== peer) return;
      this.phase = "waiting";
      this.note = "";
      this.render();
      if (this.pendingChallenge) this.sendChallenge();
    });
    peer.on("connection", (conn) => {
      if (this.peer !== peer) return;
      const cid = conn.metadata && conn.metadata.cid;
      const same = cid && cid === this.oppCid;
      const quiet = performance.now() - (this.lastSeen || 0) > 5000;
      if (this.conn && this.conn.open && !same && !quiet) {
        // a room holds two
        conn.on("open", () => {
          const say = () => this.raw(conn, { t: "full" });
          say();
          setTimeout(say, 300);
          setTimeout(say, 700);
          setTimeout(() => conn.close(), 1200);
        });
        return;
      }
      const old = this.conn;
      if (this.oppCid && cid !== this.oppCid) {
        // somebody new sat down: a fresh score sheet
        this.score = { me: 0, opp: 0 };
        this.rounds = [];
        this.matchOver = null;
      }
      this.oppCid = cid || "";
      this.adopt(conn);
      if (old) {
        try {
          old.close();
        } catch (e) {
          /* already gone */
        }
      }
    });
    peer.on("error", (err) => {
      if (this.peer !== peer) return;
      if (err && err.type === "unavailable-id" && tries < 4) {
        peer.destroy();
        this.openHostPeer(tries + 1);
        return;
      }
      this.peerError(err);
    });
    peer.on("disconnected", () => this.brokerLost(peer));
  }

  async join(text) {
    if (this.phase !== "lobby") return;
    const code = cleanCode(text);
    if (code.length < 4) {
      this.setNote("Type the room code your friend sent.");
      return;
    }
    this.readName();
    this.role = "guest";
    this.bot = null;
    this.code = code;
    this.pendingCode = code;
    this.phase = "opening";
    this.note = "";
    this.render();
    try {
      await loadPeer();
    } catch (e) {
      return this.fail("Could not load the connection code. Check your internet and try again.");
    }
    const peer = new window.Peer(brokerOptions());
    this.peer = peer;
    peer.on("open", () => {
      if (this.peer !== peer) return;
      this.dial();
    });
    peer.on("error", (err) => {
      if (this.peer !== peer) return;
      if (err && err.type === "peer-unavailable") {
        if (this.redialing) return; // the host may still be coming back
        return this.fail(`No open room with the code ${this.code}. Check it with your friend.`);
      }
      this.peerError(err);
    });
    peer.on("disconnected", () => this.brokerLost(peer));
  }

  dial() {
    if (!this.peer || this.peer.destroyed) return;
    const conn = this.peer.connect(ID_PREFIX + this.code, { reliable: true, serialization: "json", metadata: { cid: clientId() } });
    this.adopt(conn);
    const peer = this.peer;
    this.later(() => {
      if (this.peer === peer && this.phase === "opening" && !(this.conn && this.conn.open)) this.fail("Could not reach that room. Check the code, or ask your friend to make a new one.");
    }, 15000);
  }

  hello() {
    this.send({
      t: "hello",
      v: PROTOCOL,
      name: this.myName,
      fc: this.data.fc,
      elo: this.data.elo.friends,
      N: this.N,
      room: this.role === "host" ? this.room : null,
      score: this.role === "host" ? { host: this.score.me, guest: this.score.opp } : null,
    });
  }

  adopt(conn) {
    this.conn = conn;
    conn.on("open", () => {
      if (this.conn !== conn) return;
      this.redialing = false;
      this.redials = 0;
      this.lastSeen = performance.now();
      this.startBeat();
      this.hello();
      if (this.role === "host") this.send({ t: "ping", ts: performance.now() });
    });
    conn.on("data", (msg) => {
      if (this.conn !== conn || !msg || typeof msg !== "object") return;
      this.lastSeen = performance.now();
      const link = conn.fifteen || (conn.fifteen = { seq: 0, unacked: new Map(), seen: new Set() });
      if (msg.t === "ack") {
        link.unacked.delete(msg.q);
        return;
      }
      if (msg.q) {
        this.raw(conn, { t: "ack", q: msg.q });
        if (link.seen.has(msg.q)) return; // a repeat of one we already have
        link.seen.add(msg.q);
      }
      try {
        this.onData(msg);
      } catch (e) {
        console.error("1v1 message", e);
      }
    });
    conn.on("close", () => {
      if (this.conn !== conn) return;
      this.lostFriend();
    });
    conn.on("error", () => {
      /* close follows */
    });
  }

  startBeat() {
    clearInterval(this.beat);
    let last = 0;
    this.beat = setInterval(() => {
      const conn = this.conn;
      if (!conn || !conn.open || conn.bot) return;
      this.resend();
      // by the clock, not by counting ticks: a hidden tab only ticks once a second
      if (performance.now() - last < BEAT) return;
      last = performance.now();
      this.send({ t: "hb" });
      if (this.role === "host") this.send({ t: "ping", ts: performance.now() });
      if (performance.now() - this.lastSeen > SILENCE) {
        // nothing for a while: the other side closed a laptop or lost its network
        this.conn = null;
        try {
          conn.close();
        } catch (e) {
          /* already gone */
        }
        this.lostFriend();
      }
    }, BEAT / 10);
  }

  brokerLost(peer) {
    // the handshake server dropped: an open game carries on, and we ask to be listed again
    if (this.peer !== peer || peer.destroyed) return;
    setTimeout(() => {
      if (this.peer === peer && !peer.destroyed && peer.disconnected) {
        try {
          peer.reconnect();
        } catch (e) {
          /* tried */
        }
      }
    }, 1500);
  }

  peerError(err) {
    const type = (err && err.type) || "";
    if (this.conn && this.conn.open) return; // the game itself is fine
    if (type === "browser-incompatible") return this.fail("This browser cannot open a live connection. Try Chrome, Edge, Firefox or Safari.");
    if (this.phase === "opening") return this.fail("Could not connect. Check your internet and try again.");
    this.setNote("Connection trouble. Trying again…");
  }

  fail(text) {
    this.teardown();
    this.phase = "lobby";
    this.resetSeat();
    this.note = text;
    this.tab = "friends";
    this.render();
  }

  lostFriend() {
    this.conn = null;
    this.abortRound();
    this.readyMe = this.readyOpp = false;
    if (this.phase === "lobby" || this.phase === "opening") return;
    this.phase = "waiting";
    if (this.role === "guest" && !this.leftOnPurpose) {
      this.redialing = true;
      this.redials = 0;
      this.note = "Lost the connection. Trying to get back in…";
      this.redial();
    } else this.note = this.oppName ? `${this.oppName} dropped out. The room is still open with the same code.` : "";
    this.render();
  }

  redial() {
    if (!this.redialing || this.role !== "guest" || !this.peer || this.peer.destroyed) return;
    if (this.redials >= 8) {
      this.redialing = false;
      return this.fail("The room closed.");
    }
    this.redials++;
    if (this.peer.disconnected) {
      try {
        this.peer.reconnect();
      } catch (e) {
        /* tried */
      }
    }
    const conn = this.peer.connect(ID_PREFIX + this.code, { reliable: true, serialization: "json", metadata: { cid: clientId() } });
    this.adopt(conn);
    this.later(() => {
      if (this.redialing && !(this.conn && this.conn.open)) this.redial();
    }, 2500);
  }

  teardown(silent) {
    this.clearTimers();
    engineCancel(OPT_LANE);
    engineCancel(BOT_LANE);
    clearInterval(this.beat);
    this.redialing = false;
    if (this.conn && this.conn.open && !this.conn.bot) {
      try {
        this.conn.send({ t: "bye" });
      } catch (e) {
        /* closing anyway */
      }
    }
    const peer = this.peer;
    this.peer = null;
    this.conn = null;
    if (peer) {
      // give the goodbye a moment to leave
      if (silent) peer.destroy();
      else setTimeout(() => peer.destroy(), 150);
    }
    this.round = null;
    this.game = null;
  }

  leave() {
    const wasBot = !!this.bot;
    this.leftOnPurpose = true;
    this.teardown();
    this.leftOnPurpose = false;
    this.phase = "lobby";
    this.code = "";
    this.pendingCode = "";
    this.resetSeat();
    this.note = "";
    this.tab = wasBot ? "engines" : "friends";
    if (location.hash.startsWith("#versus/")) history.replaceState(null, "", "#versus");
    this.render();
  }

  /* ---------- engines ---------- */

  raceBot(bot) {
    if (this.phase !== "lobby") return;
    if (this.nameInput) this.readName();
    else this.myName = this.myName || this.defaultName();
    this.resetSeat();
    this.role = "host";
    this.bot = bot;
    this.code = "";
    this.oppName = bot.name;
    this.oppElo = bot.elo;
    // the engine sits on the other end of a line that never leaves this page
    this.conn = { open: true, bot: true, send: (msg) => this.botHears(msg), close() {} };
    this.round = null;
    this.game = null;
    this.phase = "idle";
    this.note = "";
    this.render();
    this.openingCard();
  }

  botHears(msg) {
    if (msg.t === "ready")
      this.later(() => {
        if (this.bot && this.phase === "idle") this.onData({ t: "ready" });
      }, 220);
    else if (msg.t === "g") this.later(() => this.botGriefed(msg), 90);
    else if (msg.t === "gr" && !msg.ok && msg.why === "immune") {
      // the engine's grief bounced off me: it gets the charge back and waits a moment
      const r = this.round;
      if (r && r.bg) {
        r.bg.charger.refund();
        r.bg.fireAt = performance.now() + 1500;
      }
    }
  }

  swapBot(step) {
    if (!this.bot || this.phase !== "idle") return;
    const next = BOTS[BOTS.indexOf(this.bot) + step];
    if (!next) return;
    this.bot = next;
    this.oppName = next.name;
    this.oppElo = next.elo;
    this.score = { me: 0, opp: 0 };
    this.rounds = [];
    this.round = null;
    this.game = null;
    this.matchOver = null;
    this.readyMe = this.readyOpp = false;
    this.hideVerdict();
    this.showIdleBoards();
    this.refresh();
  }

  async runBot(r) {
    let plan = null;
    try {
      plan = await r.plan;
    } catch (e) {
      console.error("1v1 engine", e);
    }
    if (!plan || this.round !== r || !this.bot) return;
    const run = new BotRun(plan, E.scrambleFromSeed(r.seed, r.N), r.N);
    r.botRun = run;
    if (this.headFor(r.rules) === "me") run.delay(r.rules.hs * 1000, 0); // my head start is the engine's wait
    const tick = () => {
      if (this.round !== r || !this.bot || r.opp.status !== "solving") return;
      const elapsed = performance.now() - r.goAt;
      const step = run.step(elapsed);
      if (step.done) return this.onData({ t: "done", n: r.n, ms: run.ms, m: step.moves });
      if (r.rules.cap && elapsed > r.rules.cap * 1000) return this.onData({ t: "dnf", n: r.n, cap: 1 });
      if (step.moved) this.onData({ t: "p", n: r.n, b: run.board.slice(), m: step.moves });
      if (r.me.status === "done" && !r.opp.passed && elapsed > r.me.ms) this.onData({ t: "passed", n: r.n });
      this.later(tick, 33);
    };
    tick();
  }

  /* ---------- messages ---------- */

  onData(msg) {
    switch (msg.t) {
      case "hello": {
        this.oppName = cleanName(msg.name) || "Friend";
        if (this.oppName === this.myName) this.oppName += " (2)";
        this.oppV = msg.v | 0 || 1;
        this.oppFc = D.isFriendCode(msg.fc) && msg.fc !== this.data.fc ? msg.fc : "";
        this.oppElo = this.oppV >= 2 && msg.elo != null ? D.cleanElo(msg.elo) : null;
        if (this.role === "guest") {
          // the host's options, with every extra it did not mention switched off (an older host knows none of them)
          const base = Object.assign({}, this.room, D.V4_OFF);
          this.room = this.oppV >= 2 ? D.cleanRoom(msg.room, base) : Object.assign(D.cleanRoom({ N: msg.N }, base), LEGACY_ROOM);
          if (msg.score) this.score = { me: msg.score.guest | 0, opp: msg.score.host | 0 };
        }
        if (this.oppFc) {
          const f = D.friend(this.oppFc);
          if (f && (f.name !== this.oppName || f.elo !== this.oppElo)) {
            f.name = this.oppName;
            if (this.oppElo != null) f.elo = this.oppElo;
            D.save();
          }
        }
        this.abortRound();
        this.round = null;
        this.game = null;
        this.matchOver = null;
        this.readyMe = this.readyOpp = false;
        this.phase = "idle";
        this.note = "";
        this.render();
        this.openingCard();
        // a friend on 5.8 is told the cut down options it can actually play
        if (this.role === "host" && this.oppV >= 2 && this.oppV < PROTOCOL) this.send({ t: "cfg", N: this.rules.N, room: this.rules });
        if (this.prefs.sounds) audio.knock();
        else audio.thunk();
        break;
      }
      case "hb":
        break;
      case "ping":
        this.send({ t: "pong", ts: msg.ts });
        break;
      case "pong":
        if (typeof msg.ts === "number") this.rtt = Math.max(0, Math.min(1500, performance.now() - msg.ts));
        break;
      case "cfg":
        if (this.role === "guest" && this.phase === "idle") {
          this.room = D.cleanRoom(msg.room || { N: msg.N }, Object.assign({}, this.room, D.V4_OFF));
          this.readyMe = this.readyOpp = false;
          this.round = null;
          this.game = null;
          this.hideVerdict();
          this.showIdleBoards();
          this.refresh();
        }
        break;
      case "ready":
        this.readyOpp = true;
        this.refresh();
        this.maybeStart();
        break;
      case "start":
        if (this.role === "guest" && this.phase === "idle" && typeof msg.seed === "string" && /^[A-Za-z0-9]{1,32}$/.test(msg.seed) && D.SIZES.includes(msg.N)) {
          // the round is played under exactly what the host sent with it
          const told = msg.room ? D.cleanRoom(msg.room, Object.assign({}, this.room, D.V4_OFF)) : Object.assign({}, this.room, D.V4_OFF);
          if (told.mode === "opt" && !D.OPT_SIZES.includes(msg.N)) break;
          this.room = told;
          this.room.N = msg.N;
          this.room.lead = D.LEADS.includes(msg.lead) ? msg.lead : 3;
          this.room.peek = msg.peek === true;
          this.beginCountdown(msg.seed, msg.N, msg.n | 0, this.room.lead * 1000, msg.fresh === true);
        }
        break;
      case "p": {
        const r = this.round;
        if (!r || msg.n !== r.n || !isBoard(msg.b, r.N)) break;
        r.opp.moves = msg.m | 0;
        r.opp.board = msg.b;
        if (this.oppView && this.phase !== "countdown") this.oppView.set(msg.b, r.N);
        this.refreshOpp();
        this.refreshTrack();
        break;
      }
      case "g":
        this.griefArrives(msg);
        break;
      case "gr":
        this.griefAnswered(msg);
        break;
      case "ob": {
        // optimal: the other player has a shorter solution than before
        const r = this.round;
        if (!r || msg.n !== r.n || r.mode !== "opt" || r.opp.status !== "solving" || !whole(msg.m)) break;
        r.opp.best = msg.m;
        r.opp.bestAt = span0(msg.ms);
        this.refreshOpp();
        flash(this.oppStateEl, "vs-beat", 300);
        break;
      }
      case "opt": {
        // optimal: the other side's solver finished first. Its answer stands in until mine finishes, as long as it can be true
        const r = this.round;
        if (!r || msg.n !== r.n || !r.opt || r.opt.exact || msg.exact !== true) break;
        if (!M.plausibleOptimal(msg.d, r.N, Math.max(r.opt.floor || 0, r.opt.d || 0), r.me.best)) break;
        r.opt.d = msg.d;
        r.opt.exact = true;
        if (r.row) {
          r.row.op = msg.d;
          D.save();
        }
        if (r.winner) this.showVerdict(r, true);
        this.refresh();
        break;
      }
      case "done": {
        const r = this.round;
        if (!r || msg.n !== r.n || r.opp.status !== "solving" || !(span0(msg.ms) > 0)) break;
        r.opp.status = "done";
        r.opp.ms = span0(msg.ms);
        r.opp.moves = whole(msg.m) ? msg.m : 0;
        if (r.mode === "opt") {
          // a length no solution of this scramble can have is no solution at all
          const o = r.opt || {};
          const least = o.exact ? o.d : Math.max(o.floor || 0, 1);
          if (r.opp.moves < least || (r.opp.moves - least) % 2 !== 0) r.opp.status = "dnf";
          else r.opp.best = r.opp.moves;
        } else {
          if (r.row) {
            r.row.oms = Math.round(r.opp.ms);
            D.save();
          }
          r.opp.board = E.solvedBoard(r.N);
          if (this.oppView) {
            this.oppView.set(r.opp.board, r.N);
            this.oppView.setRunning(false);
            if (!r.winner) this.oppView.inkWave();
          }
        }
        this.clearOppGrief(r);
        this.refreshTrack();
        this.checkPassed();
        this.decide();
        this.refresh();
        break;
      }
      case "passed": {
        const r = this.round;
        if (!r || msg.n !== r.n) break;
        r.opp.passed = true;
        this.decide();
        this.refresh();
        break;
      }
      case "dnf": {
        const r = this.round;
        if (!r || msg.n !== r.n || r.opp.status !== "solving") break;
        r.opp.status = "dnf";
        r.opp.capped = msg.cap === 1;
        this.clearOppGrief(r);
        this.decide();
        this.refresh();
        break;
      }
      case "result": {
        const r = this.round;
        if (this.role !== "guest" || !r || msg.n !== r.n || r.winner) break;
        const w = msg.w === "guest" ? "me" : msg.w === "host" ? "opp" : "draw";
        this.applyResult(w, msg.score ? { me: msg.score.guest | 0, opp: msg.score.host | 0 } : null);
        break;
      }
      case "score":
        if (this.role === "guest" && msg.score) {
          this.score = { me: msg.score.guest | 0, opp: msg.score.host | 0 };
          this.rounds = [];
          this.round = null;
          this.game = null;
          this.matchOver = null;
          this.hideVerdict();
          this.showIdleBoards();
          this.refresh();
        }
        break;
      case "friend":
        // the other player in the room put me on their list
        if (this.oppFc && !D.friend(this.oppFc)) this.addedBy({ fc: this.oppFc, name: this.oppName });
        break;
      case "full":
        this.fail("That room already has two players.");
        break;
      case "bye":
        if (this.role === "guest") this.fail(`${this.oppName || "Your friend"} closed the room.`);
        else {
          const conn = this.conn;
          this.conn = null;
          if (conn) conn.close();
          this.lostFriend();
        }
        break;
    }
  }

  /* ---------- the room ---------- */

  renderRoom() {
    clear(this.root);
    this.scoreKey = "";
    this.timeEl = h("div", { class: "figure tnum timer" }, "0.00");
    this.movesEl = h("div", { class: "figure tnum" }, "0");
    this.bestEl = h("div", { class: "figure tnum" }, "");
    this.bestStat = h("div", { class: "stat vs-beststat", hidden: true }, h("div", { class: "label" }, "best"), this.bestEl);
    this.boardWrap = h("div", { class: "board-wrap vs-board" });
    this.view = new BoardView(this.boardWrap, {
      interactive: true,
      onCell: (cell, e) => {
        if (e.pointerType !== "mouse" || this.s.mouseMode !== "hover") this.moveCell(cell);
      },
      onHover: (cell) => {
        if (this.s.mouseMode === "hover") this.moveCell(cell);
      },
      label: "Your board. Use the arrow keys to slide tiles.",
    });
    this.view.setColoring(this.s.coloring);
    this.countEl = h("div", { class: "vs-count", "aria-live": "assertive", hidden: true });
    this.verdictEl = h("div", { class: "vs-verdict", hidden: true });
    this.fuseEl = h("div", { class: "vs-fuse", "aria-hidden": "true", hidden: true });
    this.boardWrap.append(this.fuseEl, this.countEl, this.verdictEl);
    this.actionsEl = h("div", { class: "row vs-actions" });

    // the other board takes a click in a grief round: that tile gets the nail
    this.oppWrap = h("div", { class: "vs-opp-board" });
    this.oppView = new BoardView(this.oppWrap, { small: true, interactive: true, onCell: (cell) => this.nailCell(cell), label: "The other board" });
    this.oppView.setColoring(this.s.coloring);

    // the race line: a marker each, moving right as tiles reach home
    this.trackMe = h("i", { class: "vs-track-me" });
    this.trackOpp = h("i", { class: "vs-track-opp" });
    this.trackEl = h("div", { class: "vs-track", "aria-hidden": "true", hidden: true }, this.trackOpp, this.trackMe);
    this.boardWrap.append(this.trackEl); // it sits in the gap above the board, in the fuse's place once the round is on
    this.griefEl = h("div", { class: "vs-grief", hidden: true });
    this.optEl = h("div", { class: "vs-optbar", hidden: true });

    this.scoreEl = h("div", { class: "vs-score" });
    this.statusEl = h("p", { class: "vs-status", role: "status" });
    this.inviteEl = h("div", { class: "vs-invite", hidden: true });
    this.readyBtn = h("button", { class: "btn btn--primary", type: "button", onclick: () => this.pressReady() }, "Ready");
    this.giveBtn = h("button", { class: "btn btn--ghost", type: "button", hidden: true, onclick: () => this.giveUp() }, "Give up");
    this.lineBtn = h("button", { class: "btn btn--ghost", type: "button", hidden: true, onclick: () => this.playLine() }, "Show the shortest");
    this.oppNameEl = h("div", { class: "label" });
    this.oppStateEl = h("div", { class: "vs-opp-state tnum" });
    this.oppToolsEl = h("div", { class: "row vs-opp-tools" });
    this.optionsEl = h("div", { class: "vs-roomopts" });
    this.historyEl = h("div", { class: "vs-history" });
    this.roomEl = h("div", { class: "vs-roomline" });
    this.actionsEl.append(this.readyBtn, this.giveBtn, this.lineBtn);

    this.root.append(
      (this.roomRoot = h(
        "div",
        { class: "vs-room" },
        h("div", { class: "vs-top" }, this.scoreEl, this.roomEl),
        h(
          "div",
          { class: "vs-grid" },
          h(
            "div",
            { class: "vs-main" },
            h(
              "div",
              { class: "ticket vs-ticket" },
              h("div", { class: "stat" }, h("div", { class: "label" }, "time"), this.timeEl),
              this.bestStat,
              h("div", { class: "stat" }, h("div", { class: "label" }, "moves"), this.movesEl),
            ),
            this.boardWrap,
            this.griefEl,
            this.optEl,
            this.inviteEl,
            this.statusEl,
            this.actionsEl,
          ),
          h("aside", { class: "vs-side" }, h("div", { class: "vs-opp" }, this.oppNameEl, this.oppWrap, this.oppStateEl, this.oppToolsEl), this.optionsEl, this.historyEl),
        ),
      )),
    );
    this.showIdleBoards();
    this.refresh();
    const r = this.round;
    if (r && r.winner && this.phase === "idle") this.showVerdict(r, true);
  }

  showIdleBoards() {
    if (!this.view) return;
    const r = this.round;
    if (r && this.game) {
      this.view.set(this.game.board, r.N, { instant: true });
      return;
    }
    const solved = E.solvedBoard(this.N);
    this.clearRoundFx();
    this.view.clearProofed();
    this.view.set(solved, this.N, { instant: true });
    this.view.setHidden(false);
    this.oppView.clearProofed();
    this.oppView.set(solved, this.N, { instant: true });
    this.oppView.setHidden(false);
    this.timeEl.textContent = fmtTime(0);
    this.movesEl.textContent = "0";
    this.bestEl.textContent = "";
  }

  // the two names meeting over the board, once, when a match is about to start from nothing
  openingCard() {
    if (!this.prefs.fx || !this.boardWrap || this.score.me || this.score.opp || this.rounds.length) return;
    if (this.closeCard) this.closeCard();
    const rated = this.ratedNow();
    this.closeCard = versusCard(this.boardWrap, {
      me: this.myName,
      opp: this.oppName || "Friend",
      myElo: rated || this.bot ? this.myElo() : null,
      oppElo: (rated || this.bot) && this.oppElo != null ? this.oppElo : null,
      words: challengeWords(Object.assign({}, this.rules, { rated })).replace(/, /g, " · "),
    });
  }

  myElo() {
    return this.bot ? this.data.elo.engine : this.data.elo.friends;
  }
  // does a round in this room move the ratings: only a plain race on level terms
  ratedNow(rules = this.rules) {
    if (!D.rateable(rules)) return false;
    if (this.bot) return true;
    return rules.rated && this.oppElo != null && this.oppV >= 2;
  }
  // who the head start goes to, from where I sit: "me", "opp" or ""
  headFor(rules = this.rules) {
    if (!rules.hs || rules.mode === "opt") return "";
    return (rules.hsFor === "host") === (this.role === "host") ? "me" : "opp";
  }

  refresh() {
    if (!this.statusEl || this.phase === "lobby" || this.phase === "opening") return;
    const opp = this.oppName || "Friend";
    const r = this.round;
    const linked = !!(this.conn && this.conn.open);
    const rated = this.ratedNow();
    const rules = this.rules;
    const to = rules.to;

    // score line: only rebuilt when something in it changed, so a point that just rolled in is left to finish
    const key = [this.myName, opp, linked, this.score.me, this.score.opp, rated, this.myElo(), this.oppElo, to, !!this.bot].join("|");
    if (key !== this.scoreKey) {
      const was = this.shownScore;
      const point = (side) => h("b", { class: (this.score[side] > this.score[side === "me" ? "opp" : "me"] ? "is-up" : "") + (was && this.scoreKey && was[side] !== this.score[side] ? " vs-roll" : "") }, this.score[side]);
      this.myEloEl = h("small", { class: "vs-elo tnum" }, rated ? this.myElo() : "");
      clear(this.scoreEl).append(
        h("span", { class: "vs-who" }, this.myName, this.myEloEl),
        h("span", { class: "vs-points tnum" }, point("me"), h("i", null, ":"), point("opp")),
        h("span", { class: "vs-who" }, linked || this.oppName ? opp : "waiting", rated && this.oppElo != null && (linked || this.oppName) ? h("small", { class: "vs-elo tnum" }, this.oppElo) : null),
        to ? h("span", { class: "label vs-target" }, `first to ${to}`) : null,
      );
      this.scoreKey = key;
      this.shownScore = { me: this.score.me, opp: this.score.opp };
    }

    // room line
    clear(this.roomEl).append(
      this.bot ? h("span", { class: "label" }, "engine " + M.MODE_NAMES[rules.mode].toLowerCase()) : h("span", { class: "label" }, "room"),
      this.bot ? null : h("button", { class: "vs-codechip", type: "button", title: "copy the invite link", onclick: () => this.copyInvite() }, this.code),
      this.role === "host" && this.rounds.length ? h("button", { class: "btn btn--ghost btn--small", type: "button", disabled: this.phase !== "idle", onclick: () => this.resetScore() }, "Reset score") : null,
      h("button", { class: "btn btn--ghost btn--small", type: "button", onclick: () => this.leave() }, "Leave"),
    );

    const { text, tone } = this.headline(opp, r, rules);
    this.statusEl.textContent = text;
    this.statusEl.dataset.tone = tone;
    this.roomRoot.classList.toggle("is-inviting", this.phase === "waiting" && this.role === "host");
    const live = r && (this.phase === "racing" || this.phase === "countdown" || !!r.winner);
    this.roomRoot.dataset.mode = live ? r.mode : rules.mode;

    // the code, large, while the room waits for its second player
    const inviting = this.phase === "waiting" && this.role === "host";
    this.inviteEl.hidden = !inviting;
    clear(this.inviteEl);
    if (inviting) {
      const around = this.data.friends.filter((f) => this.presence.online(f.fc));
      this.inviteEl.append(
        h("div", { class: "label" }, "room code"),
        h("div", { class: "vs-bigcode" }, this.code),
        h("div", { class: "label" }, "or the link, which opens in any browser"),
        h("div", { class: "vs-link" }, this.inviteLink()),
        around.length
          ? h(
              "div",
              { class: "row vs-around" },
              h("span", { class: "label" }, "online now"),
              around.map((f) => h("button", { class: "btn btn--small", type: "button", onclick: () => this.challengeFriend(f.fc) }, `Challenge ${f.name || f.fc}`)),
            )
          : null,
      );
    }

    // buttons
    const canReady = this.phase === "idle" && linked && !this.readyMe;
    this.readyBtn.disabled = !canReady;
    this.readyBtn.hidden = this.phase === "racing" || this.phase === "countdown";
    const readyWord = this.readyMe ? "Ready" : this.matchOver ? "New match" : r ? "Next round" : "Ready";
    clear(this.readyBtn).append(this.phase === "waiting" && this.role === "host" ? "Copy invite link" : readyWord, canReady ? h("kbd", null, "Space") : null);
    if (this.phase === "waiting" && this.role === "host") {
      this.readyBtn.disabled = false;
      this.readyBtn.hidden = false;
    }
    this.giveBtn.hidden = !(this.phase === "racing" && r && r.me.status === "solving" && r.mode !== "opt");
    this.lineBtn.hidden = !(this.phase === "idle" && r && r.winner && r.mode === "opt" && r.opt && r.opt.line && !this.readyMe);

    this.renderModeBars();
    this.renderRoomOptions();
    this.refreshOpp();
    this.refreshTrack();
    this.renderHistory();
  }

  // the one line under the board that says where things stand
  headline(opp, r, rules) {
    let text = "";
    let tone = "";
    if (this.phase === "waiting") {
      text = this.note || (this.role === "host" ? "Send your friend the code or the link. The race starts when you are both ready." : "Connecting to the room…");
    } else if (this.phase === "countdown") {
      if (r.mode === "opt") text = `Same scramble for both of you. You get ${span(r.rules.limit)} to find the shortest solution you can.`;
      else text = r.rules.peek ? "Same scramble for both of you. Plan your start, the clock starts at zero." : "Same scramble for both of you. Get ready.";
      const head = this.headFor(r.rules);
      if (head) text += head === "me" ? ` You start ${r.rules.hs} s before ${opp}.` : ` ${opp} starts ${r.rules.hs} s before you.`;
    } else if (this.phase === "racing" && r) {
      if (r.mode === "opt") {
        if (r.me.status === "solving") {
          if (this.game && this.game.status === "solved") text = `Solved in ${this.game.moves.length}. R starts over for a shorter one, Z takes the last move back, Enter locks in your best.`;
          else text = r.me.best != null ? `Best so far ${r.me.best}. Keep looking, or press Enter to lock it in.` : "Fewest moves wins. Z takes a move back, R starts over, Enter locks in your best.";
        } else if (!r.winner) text = r.me.status === "done" ? `Locked in at ${r.me.moves} moves. Waiting on ${opp}…` : `No solution handed in. Waiting on ${opp}…`;
      } else if (r.me.status === "solving") {
        if (r.winner === "opp") {
          text = `${opp} took this one in ${fmtTime(r.opp.ms)}. Finish for your time, or give up.`;
          tone = "bad";
        } else if (r.winner === "me") {
          text = `${opp} gave up. The round is yours. Finish for your time, or give up.`;
          tone = "good";
        } else if (r.heldUntil) text = `${opp} has the head start. You go in ${Math.max(1, Math.ceil((r.heldUntil - performance.now()) / 1000))}.`;
        else text = r.mode === "grief" ? "Go. Spend a charge with Z, X, C or V. Click a tile on their board to nail that one." : "Go.";
      } else if (!r.winner) text = r.me.status === "done" ? `Done in ${fmtTime(r.me.ms)}. Waiting on ${opp}…` : r.me.capped ? `Your time ran out. ${opp} is still on the clock…` : `Waiting on ${opp}…`;
    } else if (this.phase === "idle") {
      if (r && r.winner) {
        text = r.mode === "opt" ? this.optWords(opp, r) : this.raceWords(opp, r);
        tone = r.winner === "me" ? "good" : r.winner === "opp" ? "bad" : "";
        if (r.delta != null && r.eloTo != null) text += ` Rating ${signed(r.delta)}, now ${r.eloTo}.`;
        if (this.matchOver) text += this.matchOver === "me" ? ` That is the match, ${this.score.me} to ${this.score.opp}.` : ` ${opp} takes the match, ${this.score.opp} to ${this.score.me}.`;
        if (this.readyMe && !this.readyOpp) text += ` Waiting on ${opp}.`;
        else if (!this.readyMe && this.readyOpp && !this.bot) text += ` ${opp} is ready.`;
      } else if (this.readyMe && !this.readyOpp) text = `You are ready. Waiting on ${opp}.`;
      else if (!this.readyMe && this.readyOpp) text = `${opp} is ready. Press Space when you are.`;
      else if (this.bot) {
        const pace = rules.mode === "opt" ? `about ${M.botTypical(this.bot, this.N)} moves on this board` : `about ${about(typicalMs(this.bot, this.N))} on this board`;
        text = `${opp}, rated ${this.bot.elo}, ${pace}. Press Space when you are ready.`;
      } else text = `${opp} is in. Press Space when you are ready.`;
      if (!this.bot && this.oppV < PROTOCOL && !(r && r.winner)) text += this.oppV < 2 ? " They are on an older version, so room options and ratings are off until they update." : " They are on an older version, so grief, optimal, big boards and the extras are off until they update.";
    }
    return { text, tone };
  }

  raceWords(opp, r) {
    const me = r.me,
      them = r.opp;
    const mine = fmtTime(me.ms),
      theirs = fmtTime(them.ms);
    if (r.winner === "me") {
      if (me.status === "done" && them.status === "done") return `You win the round, ${mine} to ${theirs}.`;
      if (me.status === "done") return them.status === "dnf" ? `You win the round with ${mine}. ${opp} ${them.capped ? "ran out of time" : "gave up"}.` : `You win the round with ${mine}.`;
      return `You win the round. ${opp} gave up first.`;
    }
    if (r.winner === "opp") {
      if (me.status === "done" && them.status === "done") return `${opp} wins the round, ${theirs} to your ${mine}.`;
      if (them.status === "done") return me.capped ? `${opp} wins the round with ${theirs}. Your time ran out.` : `${opp} wins the round with ${theirs}.`;
      return `${opp} wins the round. You gave up first.`;
    }
    return me.status === "done" ? `Dead even at ${mine}. No point.` : "Nobody finished. No point.";
  }

  optWords(opp, r) {
    const me = r.me,
      them = r.opp;
    let text;
    if (r.winner === "me") {
      if (me.status === "done" && them.status === "done") text = me.moves === them.moves ? `You win the round: you both found ${me.moves}, and you got there first.` : `You win the round, ${me.moves} moves to ${them.moves}.`;
      else text = `You win the round with ${me.moves} moves. ${opp} handed in no solution.`;
    } else if (r.winner === "opp") {
      if (me.status === "done" && them.status === "done") text = me.moves === them.moves ? `${opp} wins the round: you both found ${me.moves}, and they got there first.` : `${opp} wins the round, ${them.moves} moves to your ${me.moves}.`;
      else text = `${opp} wins the round with ${them.moves} moves. You handed in no solution.`;
    } else text = me.status === "done" ? `Dead even at ${me.moves} moves. No point.` : "Nobody found a solution. No point.";
    const o = r.opt;
    if (o && o.d > 0) {
      if (o.exact) text += me.status === "done" && me.moves === o.d ? ` That is the shortest there is.` : ` The shortest is ${o.d}.`;
      else text += ` The shortest is at least ${o.d}.`;
    }
    return text;
  }

  /* ---------- the bars under the board: grief charges, optimal controls ---------- */

  renderModeBars() {
    const r = this.round;
    const waiting = this.phase === "waiting";
    const live = r && (this.phase === "racing" || this.phase === "countdown" || !!r.winner);
    const mode = live ? r.mode : this.rules.mode;
    this.griefEl.hidden = waiting || mode !== "grief";
    this.optEl.hidden = waiting || mode !== "opt";
    this.bestStat.hidden = mode !== "opt";
    if (!this.griefEl.hidden) this.renderGrief(r);
    else if (this.giveBtn.parentNode !== this.actionsEl) this.actionsEl.insertBefore(this.giveBtn, this.lineBtn);
    if (!this.optEl.hidden) this.renderOptBar(r);
    if (mode === "opt") this.bestEl.textContent = r && r.me.best != null && live ? String(r.me.best) : "";
  }

  griefLive(r) {
    return !!(r && r.g && this.phase === "racing" && r.me.status === "solving" && r.opp.status === "solving" && !r.winner);
  }

  renderGrief(r, popped = -1) {
    const live = this.griefLive(r);
    const now = performance.now();
    const n = live ? r.g.charger.n : 0;
    const pips = [];
    for (let i = 0; i < M.MAX_CHARGES; i++) {
      const pip = h("i", { class: "vs-pip" + (i < n ? " is-full" : live && i === n ? " is-charging" : "") + (i === popped ? " is-new" : "") });
      if (live && i === n) {
        // the pip that is filling picks its animation up from where the clock is, so a redraw never restarts it
        const every = r.g.charger.every;
        pip.style.animationDuration = every + "ms";
        pip.style.animationDelay = -Math.round(r.g.charger.progress(now) * every) + "ms";
      }
      pips.push(pip);
    }
    clear(this.griefEl).append(
      h("div", { class: "vs-pips", role: "img", "aria-label": `${n} of ${M.MAX_CHARGES} charges` }, pips),
      h(
        "div",
        { class: "vs-gbtns" },
        M.GRIEFS.map((g) => h("button", { class: "vs-gbtn", type: "button", "data-k": g.id, title: g.note, disabled: !live || n < 1, onclick: () => this.fireGrief(g.id) }, g.name, h("kbd", null, g.key))),
      ),
    );
    // while the round is on, Give up rides at the end of this bar instead of taking a row of its own
    if (this.phase === "racing") this.griefEl.append(this.giveBtn);
    else if (this.giveBtn.parentNode !== this.actionsEl) this.actionsEl.insertBefore(this.giveBtn, this.lineBtn);
  }

  renderOptBar(r) {
    const mine = !!r && r.mode === "opt" && this.phase === "racing" && r.me.status === "solving";
    const moved = mine && this.game && this.game.moves.length > 0;
    clear(this.optEl).append(
      h("button", { class: "btn btn--small btn--ghost", type: "button", disabled: !moved, onclick: () => this.optUndo() }, "Undo", h("kbd", null, "Z")),
      h("button", { class: "btn btn--small btn--ghost", type: "button", disabled: !moved, onclick: () => this.optReset() }, "Start over", h("kbd", null, "R")),
      h("button", { class: "btn btn--small" + (mine && r.me.best != null ? " btn--primary" : ""), type: "button", disabled: !mine, onclick: () => this.optLock() }, mine && r.me.best == null ? "Hand in nothing" : "Lock in", h("kbd", null, "Enter")),
    );
  }

  // whoever made the room sets it up between rounds; the guest reads the same line
  renderRoomOptions() {
    const el = clear(this.optionsEl);
    const mine = this.role === "host" && (this.phase === "idle" || this.phase === "waiting");
    const legacy = !this.bot && this.oppV < 2 && !!this.oppName;
    const old = !this.bot && this.oppV < PROTOCOL && !!this.oppName; // a friend on 5.8: plain races only
    const rules = this.rules;
    if (!mine) {
      const head = this.headFor(rules);
      el.append(
        h("span", { class: "label" }, "room"),
        h("p", { class: "hint-text vs-roomwords" }, roomWords(Object.assign({}, rules, { rated: this.ratedNow() })) + (head ? ` · ${head === "me" ? "you get" : (this.oppName || "they") + " gets"} a ${rules.hs} s head start` : "")),
        rules.mode !== "race" ? h("p", { class: "hint-text vs-roomwords" }, M.MODE_NOTES[rules.mode]) : null,
      );
      return;
    }
    const pick = (key) => (value) => this.setRoom({ [key]: value });
    const opt = (label, control) => h("div", { class: "vs-opt" }, h("span", { class: "label" }, label), control);
    const sizes = old ? D.SIZES_OLD : rules.mode === "opt" ? D.OPT_SIZES : D.SIZES;
    if (!old) el.append(opt("kind", seg(D.MODES.map((m) => ({ value: m, label: M.MODE_NAMES[m], title: M.MODE_NOTES[m] })), rules.mode, pick("mode"), "Kind of round")), h("p", { class: "hint-text vs-roomwords" }, M.MODE_NOTES[rules.mode]));
    el.append(opt("board", seg(sizes.map((n) => ({ value: n, label: `${n}x${n}` })), rules.N, pick("N"), "Board size")));
    if (legacy) return;
    const targets = old ? D.TARGETS_OLD : D.TARGETS;
    const custom = old
      ? null
      : h("input", {
          type: "number",
          class: "vs-num",
          min: 0,
          max: D.MAX_TARGET,
          step: 1,
          value: targets.includes(rules.to) ? "" : rules.to,
          placeholder: "other",
          title: `any number of rounds up to ${D.MAX_TARGET}`,
          "aria-label": "First to this many rounds",
          onchange: (e) => {
            if (e.target.value.trim() === "") return this.refresh();
            this.setRoom({ to: Math.max(0, Math.min(D.MAX_TARGET, Math.round(Number(e.target.value)) || 0)) });
          },
        });
    const leads = this.oppName && !this.bot && this.oppV < 3 ? D.LEADS_OLD : old ? D.LEADS_V3 : D.LEADS;
    el.append(
      h(
        "div",
        { class: "vs-opt" },
        h("span", { class: "label" }, "first to"),
        h("div", { class: "vs-optrow" }, seg(targets.map((n) => ({ value: n, label: n ? String(n) : "off", title: n ? `a match is first to ${n} rounds` : "single rounds, no match" })), rules.to, pick("to"), "Match length"), custom),
      ),
      opt(rules.peek ? "inspection" : "countdown", seg(leads.map((n) => ({ value: n, label: `${n} s` })), rules.lead, pick("lead"), "Countdown")),
    );
    if (rules.mode === "grief") el.append(opt("charges", seg(D.PACES.map((p) => ({ value: p, label: p, title: `a charge every ${about(M.chargeEvery(rules.N, p))}` })), rules.pace, pick("pace"), "How fast charges arrive")));
    if (rules.mode === "opt") el.append(opt("time to solve", seg(D.LIMITS.map((s) => ({ value: s, label: span(s) })), rules.limit, pick("limit"), "Time to find the shortest solution")));
    const timed = rules.mode !== "opt";
    const head = rules.hs ? rules.hsFor : "";
    const body = h(
      "div",
      { class: "more-body vs-morebody" },
      toggle("Show the board during the countdown", rules.peek, pick("peek"), "Inspection time: read the scramble and plan before the clock starts."),
      !old && timed ? toggle("Hide the numbers", rules.blind, pick("blind"), "A blind race: every number goes dark the moment the clock starts.") : null,
      !old && timed
        ? h(
            "div",
            { class: "vs-opt" },
            h("span", { class: "label" }, "head start"),
            seg(
              [
                { value: "", label: "nobody" },
                { value: "host", label: "me" },
                { value: "guest", label: this.oppName || "them" },
              ],
              head,
              (who) => this.setRoom(who ? { hsFor: who, hs: rules.hs || 5 } : { hs: 0 }),
              "Who gets a head start",
            ),
          )
        : null,
      !old && timed && head ? opt("by", seg(D.HEADS.slice(1).map((s) => ({ value: s, label: `${s} s` })), rules.hs, pick("hs"), "Length of the head start")) : null,
      !old && timed ? opt("time limit", seg(D.CAPS.map((s) => ({ value: s, label: s ? span(s) : "off", title: s ? `anyone still solving after ${span(s)} is out of the round` : "no limit" })), rules.cap, pick("cap"), "Round time limit")) : null,
      this.bot
        ? null
        : toggle("Rated", rules.rated && D.rateable(rules), pick("rated"), D.rateable(rules) ? "Rounds move both players' rating against friends." : "Only a plain race on level terms is rated: no grief, no head start, numbers showing.", !D.rateable(rules)),
    );
    const more = h("details", { class: "more vs-more", open: !!this.moreOpen }, h("summary", null, "more options"), body);
    more.addEventListener("toggle", () => (this.moreOpen = more.open));
    el.append(more);
  }

  setRoom(changes) {
    if (this.role !== "host" || (this.phase !== "idle" && this.phase !== "waiting")) return;
    const next = D.cleanRoom(Object.assign({}, this.room, changes));
    const keys = Object.keys(next).filter((k) => next[k] !== this.room[k]);
    if (!keys.length) return this.refresh(); // a typed number that was no change: put the control back as it was
    const wasTo = this.rules.to;
    this.room = next;
    this.saveRoom();
    this.readyMe = this.readyOpp = false;
    if (keys.some((k) => k === "N" || k === "to" || k === "mode")) {
      this.round = null;
      this.game = null;
      this.hideVerdict();
    }
    this.send({ t: "cfg", N: this.rules.N, room: this.rules });
    if (this.rules.to !== wasTo && (this.score.me || this.score.opp || this.matchOver)) {
      // a new match length starts a new match
      this.score = { me: 0, opp: 0 };
      this.rounds = [];
      this.matchOver = null;
      this.send({ t: "score", score: { host: 0, guest: 0 } });
    }
    this.showIdleBoards();
    this.refresh();
  }

  refreshOpp() {
    if (!this.oppNameEl) return;
    const r = this.round;
    const linked = !!(this.conn && this.conn.open);
    this.oppNameEl.textContent = this.oppName || "your friend";
    let text = "";
    if (!linked) text = this.oppName ? "not connected" : "not here yet";
    else if (!r || this.phase === "countdown") text = this.readyOpp ? "ready" : this.phase === "countdown" || this.bot ? "" : "not ready";
    else if (r.mode === "opt") {
      if (r.opp.status === "done") text = `locked in · ${r.opp.moves} moves`;
      else if (r.opp.status === "dnf") text = "no solution";
      else if (this.phase === "idle") text = this.readyOpp ? "ready" : "";
      else text = r.opp.best ? `best ${r.opp.best} · trying again` : `looking · ${r.opp.moves} moves in`;
    } else if (r.opp.status === "done") text = `${fmtTime(r.opp.ms)} · ${r.opp.moves} moves`;
    else if (r.opp.status === "dnf") text = r.opp.capped ? "out of time" : "gave up";
    else if (this.phase === "idle") text = this.readyOpp ? "ready" : `still solving · ${r.opp.moves} moves`;
    else text = `${r.opp.moves} moves`;
    this.oppStateEl.textContent = text;
  }

  // where each of us is along the race line
  refreshTrack() {
    if (!this.trackEl) return;
    const r = this.round;
    const on = !!r && r.mode !== "opt" && (this.phase === "racing" || (this.phase === "idle" && !!r.winner));
    this.trackEl.hidden = !on;
    if (!on) return;
    const total = r.N * r.N - 1;
    const mine = r.me.status === "done" ? total : this.game ? M.homeCount(this.game.board) : 0;
    const theirs = r.opp.status === "done" ? total : r.opp.board ? M.homeCount(r.opp.board) : 0;
    this.trackMe.style.setProperty("--p", (mine / total).toFixed(3));
    this.trackOpp.style.setProperty("--p", (theirs / total).toFixed(3));
    this.trackMe.classList.toggle("is-home", mine === total);
    this.trackOpp.classList.toggle("is-home", theirs === total);
  }

  renderHistory() {
    // the tools under the other board: add a friend, or step to the next engine
    const tools = clear(this.oppToolsEl);
    if (this.bot) {
      const i = BOTS.indexOf(this.bot);
      const idle = this.phase === "idle";
      tools.append(
        h("button", { class: "btn btn--ghost btn--small", type: "button", disabled: !idle || i <= 0, onclick: () => this.swapBot(-1) }, "Easier"),
        h("button", { class: "btn btn--ghost btn--small", type: "button", disabled: !idle || i >= BOTS.length - 1, onclick: () => this.swapBot(1) }, "Harder"),
      );
    } else if (this.oppFc && this.conn && this.conn.open) {
      if (D.friend(this.oppFc)) tools.append(h("span", { class: "hint-text" }, "on your friends list"));
      else tools.append(h("button", { class: "btn btn--small", type: "button", onclick: () => this.addOpponent() }, "Add friend"));
    }

    clear(this.historyEl);
    const id = this.bot ? this.bot.id : this.oppFc;
    const kind = this.bot ? "e" : "f";
    const all = this.oppName ? D.tally(this.data.log.filter((x) => x.k === kind && (id ? x.id === id : x.o === this.oppName))) : null;
    if (all && all.n) this.historyEl.append(h("p", { class: "hint-text" }, `All time against ${this.oppName}: ${all.w} won, ${all.l} lost${all.d ? `, ${all.d} drawn` : ""}.`));
    const done = this.rounds.filter((x) => x.winner);
    if (!done.length) return;
    const cell = (x, p) => (p.status === "done" ? (x.mode === "opt" ? `${p.moves} moves` : fmtTime(p.ms)) : p.status === "dnf" ? (x.mode === "opt" ? "none" : p.capped ? "time" : "gave up") : "…");
    this.historyEl.append(
      h(
        "table",
        { class: "ledger vs-ledger" },
        h("thead", null, h("tr", null, h("th", null, "round"), h("th", { class: "tnum" }, "you"), h("th", { class: "tnum" }, this.oppName || "friend"), h("th", { class: "tnum" }, "rating"))),
        h(
          "tbody",
          null,
          done
            .slice()
            .reverse()
            .slice(0, 12)
            .map((x) =>
              h(
                "tr",
                null,
                h("td", null, `${x.n} · ${x.N}x${x.N}${x.mode === "grief" ? " grief" : x.mode === "opt" ? " opt" : ""}`),
                h("td", { class: "tnum" + (x.winner === "me" ? " is-win" : "") }, cell(x, x.me)),
                h("td", { class: "tnum" + (x.winner === "opp" ? " is-win" : "") }, cell(x, x.opp)),
                h("td", { class: "tnum" }, x.delta != null && x.eloTo != null ? signed(x.delta) : ""),
              ),
            ),
        ),
      ),
    );
  }

  addOpponent() {
    if (!this.oppFc) return;
    this.addFriendCode(this.oppFc, this.oppName);
    this.send({ t: "friend" });
    const f = D.friend(this.oppFc);
    if (f) {
      f.told = true;
      if (this.oppElo != null) f.elo = this.oppElo;
      D.save();
    }
    this.refresh();
  }

  copyInvite() {
    const link = this.inviteLink();
    copyText(`Race me on Fifteen Press: ${link} (room code ${this.code})`).then((ok) => toast(ok ? "Invite copied. Paste it to your friend." : "Could not copy. The code is " + this.code));
  }

  resetScore() {
    if (this.role !== "host" || this.phase !== "idle") return;
    this.score = { me: 0, opp: 0 };
    this.rounds = [];
    this.round = null;
    this.game = null;
    this.matchOver = null;
    this.send({ t: "score", score: { host: 0, guest: 0 } });
    this.hideVerdict();
    this.showIdleBoards();
    this.refresh();
  }

  /* ---------- a round ---------- */

  pressReady() {
    if (this.phase === "waiting" && this.role === "host") return this.copyInvite();
    if (this.phase !== "idle" || this.readyMe || !(this.conn && this.conn.open)) return;
    this.readyMe = true;
    this.send({ t: "ready" });
    this.refresh();
    this.maybeStart();
  }

  maybeStart() {
    if (this.role !== "host" || this.phase !== "idle" || !this.readyMe || !this.readyOpp) return;
    const seed = E.randomSeed(8);
    const fresh = !!this.matchOver;
    const n = fresh ? 1 : (this.rounds.length ? this.rounds[this.rounds.length - 1].n : 0) + 1;
    const rules = this.rules;
    const lead = rules.lead * 1000;
    const msg = { t: "start", n, seed, N: rules.N, lead: rules.lead, peek: rules.peek, fresh };
    if (this.oppV >= PROTOCOL) msg.room = rules; // a newer friend plays under the whole set of options
    this.send(msg);
    // the friend hears about it half a round trip later, so wait that long to count down together
    this.beginCountdown(seed, rules.N, n, lead + (this.bot ? 0 : this.rtt / 2), fresh, rules);
    this.send({ t: "ping", ts: performance.now() });
  }

  beginCountdown(seed, N, n, lead, fresh, hostRules) {
    this.clearTimers();
    if (this.closeCard) this.closeCard();
    // the options this round is played under, fixed now: nothing changed later can touch a round in flight
    const rules = Object.assign({}, hostRules || this.rules, { N });
    this.N = N;
    this.readyMe = this.readyOpp = false;
    if (fresh) {
      // the last match is over: a clean sheet for the next one
      this.score = { me: 0, opp: 0 };
      this.rounds = [];
      this.matchOver = null;
    }
    this.phase = "countdown";
    const board = E.scrambleFromSeed(seed, N);
    const r = {
      n,
      N,
      seed,
      mode: rules.mode,
      rules,
      winner: null,
      me: { status: "solving", ms: 0, moves: 0, passed: false, best: null, bestAt: 0 },
      opp: { status: "solving", ms: 0, moves: 0, passed: false, best: null, bestAt: 0, board: board.slice() },
    };
    this.round = r;
    this.rounds.push(r);
    if (r.mode === "opt") this.optSearch(r, board, lead);
    else if (this.bot) r.plan = planRace(this.bot, board, N, lead).catch(() => null);
    const game = new Game({ N, board, seed, mode: "seed", label: "1v1" });
    this.game = game;
    game.on((type, data) => this.onGame(game, type, data));
    if (!this.view) this.renderRoom();
    this.hideVerdict();
    this.clearRoundFx();
    const covered = !rules.peek;
    this.view.clearProofed();
    this.view.fast = !!this.s.speedMode;
    this.view.set(board, N, { instant: true });
    this.view.setHidden(covered);
    this.oppView.clearProofed();
    this.oppView.set(board, N, { instant: true });
    this.oppView.setHidden(covered);
    this.timeEl.textContent = fmtTime(0);
    this.movesEl.textContent = "0";
    this.bestEl.textContent = "";
    this.goAt = performance.now() + lead;
    this.countEl.hidden = false;
    this.countEl.classList.toggle("is-peek", !covered);
    this.timeEl.classList.toggle("is-inspect", !covered);
    this.countEl.textContent = "";
    this.burnFuse(lead);
    this.refresh();
    const tick = () => {
      if (this.round !== r || this.phase !== "countdown") return;
      const left = this.goAt - performance.now();
      if (left <= 0) return this.go(r);
      const shown = String(Math.ceil(left / 1000));
      if (this.countEl.textContent !== shown) {
        this.countEl.textContent = shown;
        if (!covered) this.timeEl.textContent = shown; // the inspection counts down in the clock, off the board
        if (left <= 3000) {
          this.sfx("count", shown === "1"); // a long inspection stays quiet until the last three
          if (this.prefs.fx) flash(covered ? this.countEl : this.timeEl, "vs-beat", 320);
        }
      }
      this.later(tick, Math.min(50, left));
    };
    tick();
  }

  // a line along the top of the board that burns down over a stretch of time: the countdown, or an optimal round
  burnFuse(ms) {
    const el = this.fuseEl;
    if (!el) return;
    el.hidden = false;
    el.style.animationDuration = Math.max(1, Math.round(ms)) + "ms";
    replay(el, "is-burning");
  }

  go(r) {
    const rules = r.rules;
    this.phase = "racing";
    this.goAt = performance.now();
    r.goAt = this.goAt;
    this.countEl.hidden = true;
    this.countEl.textContent = "";
    this.timeEl.classList.remove("is-inspect");
    this.timeEl.textContent = fmtTime(0);
    this.fuseEl.hidden = true;
    this.view.setHidden(false);
    this.oppView.setHidden(false);
    if (!rules.peek) this.view.enter();
    const blind = !!rules.blind && r.mode !== "opt";
    this.view.setMods({ "mod-blind": blind });
    this.oppView.setMods({ "mod-blind": blind });
    this.view.setRunning(true);
    this.oppView.setRunning(blind);
    if (this.prefs.sounds) audio.go();
    else audio.thunk();
    if (this.prefs.fx) ring(this.boardWrap);

    // a head start: the one without it sits the first seconds out
    const head = this.headFor(rules);
    if (head === "opp") {
      r.heldUntil = this.goAt + rules.hs * 1000;
      r.heldMs = rules.hs * 1000;
      r.heldSec = 0;
      this.boardWrap.classList.add("is-held");
    } else if (head === "me") {
      r.oppHeldUntil = this.goAt + rules.hs * 1000;
      this.oppWrap.classList.add("is-held");
    }
    if (rules.cap && r.mode !== "opt") r.capAt = this.goAt + rules.cap * 1000;
    if (r.mode === "grief") {
      const every = M.chargeEvery(r.N, rules.pace);
      r.g = { charger: new M.Charger(every, this.goAt), frozenUntil: 0, inkUntil: 0, nailTile: 0, nailUntil: 0, immuneUntil: 0, sent: new Map(), seq: 0, took: 0, asked: 0, askedAt: 0, blockedAt: 0 };
      r.og = { frozenUntil: 0, inkUntil: 0, nailTile: 0, nailUntil: 0 };
      if (this.bot) r.bg = { charger: new M.Charger(every, this.goAt), immuneUntil: 0, fireAt: 0, seq: 0 };
    }
    if (r.mode === "opt") {
      r.opt.deadline = this.goAt + rules.limit * 1000;
      r.opt.lastSec = 99;
      this.burnFuse(rules.limit * 1000);
    }
    this.refresh();
    const frame = () => {
      if (this.round !== r || this.phase !== "racing" || r.me.status !== "solving") return;
      const now = performance.now();
      this.timeEl.textContent = r.mode === "opt" ? clockLeft(r.opt.deadline - now) : fmtTime(now - this.goAt);
      this.tickRound(r, now);
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
    // a hidden tab stops drawing, and an optimal round runs on after I lock in: keep the clock checks alive
    const slow = () => {
      if (this.round !== r || this.phase !== "racing") return;
      this.tickRound(r, performance.now());
      this.later(slow, 250);
    };
    this.later(slow, 250);
    if (this.bot) {
      if (r.mode === "opt") this.runBotOpt(r);
      else this.runBot(r);
    }
  }

  // everything that happens on the clock while a round runs
  tickRound(r, now) {
    this.checkPassed();
    if (r.heldUntil) {
      if (now >= r.heldUntil) {
        r.heldUntil = 0;
        this.boardWrap.classList.remove("is-held");
        if (this.prefs.fx) ring(this.boardWrap);
        this.sfx("count", true);
        this.refresh();
      } else {
        // the line under the board counts the wait down, so nothing has to sit on the tiles
        const sec = Math.ceil((r.heldUntil - now) / 1000);
        if (sec !== r.heldSec) {
          r.heldSec = sec;
          this.statusEl.textContent = `${this.oppName || "Your friend"} has the head start. You go in ${sec}.`;
        }
      }
    }
    if (r.oppHeldUntil && now >= r.oppHeldUntil) {
      r.oppHeldUntil = 0;
      this.oppWrap.classList.remove("is-held");
    }
    if (r.capAt && now >= r.capAt && r.me.status === "solving") {
      r.me.capped = true;
      return this.giveUp();
    }
    if (r.mode === "grief") this.tickGrief(r, now);
    else if (r.mode === "opt") this.tickOpt(r, now);
  }

  racing() {
    const r = this.round;
    return this.phase === "racing" && r && r.me.status === "solving" && this.game;
  }

  onGame(game, type, data) {
    const r = this.round;
    if (game !== this.game || !r) return;
    if (type === "move") {
      this.view.set(game.board, game.N);
      if (r.mode !== "opt") r.me.moves = game.moves.length;
      this.movesEl.textContent = String(game.moves.length);
      audio.tock({ tile: data.tile, col: data.to % game.N, N: game.N, home: data.to === data.tile - 1 });
      this.queueProgress();
      this.refreshTrack();
      if (r.mode === "opt" && game.moves.length === 1) this.renderOptBar(r); // undo and start over wake up
    } else if (type === "solved") {
      if (r.mode === "opt") return this.optSolved(r, game);
      r.me.status = "done";
      r.me.ms = Math.max(1, Math.round(game.finishedAt - this.goAt));
      r.me.moves = game.moves.length;
      this.timeEl.textContent = fmtTime(r.me.ms);
      this.view.setRunning(false);
      this.clearMyGrief(r, true);
      this.view.inkWave();
      audio.chime();
      this.flushProgress();
      this.send({ t: "done", n: r.n, ms: r.me.ms, m: r.me.moves });
      if (r.row) {
        // the round was already called while I was still solving: fill in my own time
        r.row.ms = r.me.ms;
        r.row.m = r.me.moves;
        D.save();
      }
      this.refreshTrack();
      this.decide();
      this.settle();
    }
  }

  queueProgress() {
    if (this.progTimer) return;
    this.progTimer = setTimeout(() => this.flushProgress(), 70);
  }
  flushProgress() {
    clearTimeout(this.progTimer);
    this.progTimer = 0;
    const r = this.round;
    if (r && this.game) this.send({ t: "p", n: r.n, b: this.game.board, m: this.game.moves.length });
  }

  // still solving after the other clock stopped: the round is theirs
  checkPassed() {
    const r = this.round;
    if (!r || r.mode === "opt" || r.me.status !== "solving" || r.me.passed || r.opp.status !== "done" || this.phase !== "racing") return;
    if (performance.now() - this.goAt > r.opp.ms) {
      r.me.passed = true;
      this.send({ t: "passed", n: r.n });
      this.decide();
      this.refresh();
    }
  }

  giveUp() {
    const r = this.round;
    if (!this.racing()) return;
    if (r.mode === "opt") return this.optStop(r);
    r.me.status = "dnf";
    this.view.setRunning(false);
    this.clearMyGrief(r, true);
    this.send({ t: "dnf", n: r.n, cap: r.me.capped ? 1 : 0 });
    this.decide();
    this.settle();
  }

  // the host calls the round and tells the guest, so both score sheets always agree
  decide() {
    const r = this.round;
    if (this.role !== "host" || !r || r.winner) return;
    const w = M.callRound(r.mode, r.me, r.opp);
    if (!w) return;
    const score = { host: this.score.me + (w === "host" ? 1 : 0), guest: this.score.opp + (w === "guest" ? 1 : 0) };
    this.send({ t: "result", n: r.n, w, score });
    this.applyResult(w === "host" ? "me" : w === "guest" ? "opp" : "draw", { me: score.host, opp: score.guest });
  }

  applyResult(winner, score) {
    const r = this.round;
    if (!r || r.winner) return;
    r.winner = winner;
    if (score) this.score = score;
    const opt = r.mode === "opt";
    const nobody = winner === "draw" && r.me.status !== "done";
    if (this.oppName && !nobody) {
      // each side works out its own rating change from the same two numbers, so the two always mirror each other
      const kind = this.bot ? "engine" : "friends";
      const rated = this.ratedNow(r.rules);
      const before = this.data.elo[kind];
      const out = D.recordRace({
        kind,
        opp: this.oppName,
        id: this.bot ? this.bot.id : this.oppFc,
        N: r.N,
        result: winner === "me" ? "w" : winner === "opp" ? "l" : "d",
        ms: !opt && r.me.status === "done" ? r.me.ms : 0,
        oppMs: !opt && r.opp.status === "done" ? r.opp.ms : 0,
        moves: opt ? (r.me.status === "done" ? r.me.moves : 0) : r.me.moves,
        oppElo: this.oppElo,
        rated,
        mode: r.mode,
        oppMoves: opt && r.opp.status === "done" ? r.opp.moves : 0,
        optimal: opt && r.opt && r.opt.exact ? r.opt.d : 0,
        held: r.heldMs ? Math.round(r.heldMs / 1000) : 0,
      });
      r.row = this.data.log[this.data.log.length - 1];
      if (rated) {
        r.delta = out.delta;
        r.eloFrom = before;
        r.eloTo = out.rating;
        if (!this.bot) {
          this.oppElo = D.cleanElo(this.oppElo - out.delta);
          const f = this.oppFc && D.friend(this.oppFc);
          if (f) {
            f.elo = this.oppElo;
            D.save();
          }
          this.presence.announce();
        }
      }
    }
    const to = r.rules.to;
    if (to && !this.matchOver && (this.score.me >= to || this.score.opp >= to)) {
      this.matchOver = this.score.me >= to ? "me" : "opp";
      D.recordMatch(this.matchOver === "me");
    }
    if (winner === "opp" && r.me.status === "solving") {
      // beaten to it while still solving: hear it now, see it when my own board is done
      r.toldLoss = true;
      if (this.prefs.sounds) audio.lose();
      else audio.fail();
    }
    if (r.g) this.renderGrief(r); // nothing left to fire at
    this.settle();
  }

  // back to the waiting room once the round is called and my own board is finished
  settle() {
    const r = this.round;
    if (r && r.winner && r.me.status !== "solving" && this.phase === "racing") {
      this.phase = "idle";
      cancelAnimationFrame(this.raf);
      this.fuseEl.hidden = true;
      this.clearRoundFx(true);
      this.refresh();
      this.celebrate(r);
      return;
    }
    this.refresh();
  }

  // the moment a round is over for me: the word across the board, the sound, the paper
  celebrate(r) {
    this.showVerdict(r, false);
    const match = this.matchOver;
    if (r.winner === "me") {
      if (this.prefs.fx) {
        confetti(match === "me" ? this.roomRoot : this.boardWrap, { big: match === "me" });
        if (match === "me") fireworks(this.roomRoot);
      }
      this.later(() => this.sfx(match === "me" ? "fanfare" : "win"), 160);
    } else if (r.winner === "opp" && !r.toldLoss) this.later(() => this.sfx("lose"), 160);
    if (r.mode === "opt" && r.opt && r.opt.d > 0) this.later(() => this.sfx("reveal"), 700);
  }

  showVerdict(r, quiet) {
    const el = this.verdictEl;
    if (!el) return;
    const match = this.matchOver;
    const still = quiet || !this.prefs.fx || motion.reduced;
    const word = match ? (match === "me" ? "match won" : "match lost") : r.winner === "me" ? "round won" : r.winner === "opp" ? "round lost" : "no point";
    const sub = match ? `${this.score.me} to ${this.score.opp}` : r.me.status !== "done" ? "" : r.mode === "opt" ? `${r.me.moves} moves` : fmtTime(r.me.ms);
    const wordEl = h("div", { class: "vs-verdict-word" });
    if (still) wordEl.textContent = word;
    else letters(wordEl, word);
    clear(el).append(wordEl, sub ? h("div", { class: "vs-verdict-sub tnum" }, sub) : null);
    if (r.mode === "opt") el.append(this.optBars(r, still));
    if (r.delta != null && r.eloTo != null) {
      const num = h("b", { class: "tnum" }, quiet ? r.eloTo : r.eloFrom);
      el.append(h("div", { class: "vs-verdict-elo tnum" }, "rating ", num, h("span", { "data-up": r.delta > 0 ? "1" : null }, ` ${signed(r.delta)}`)));
      if (!quiet) countTo(num, r.eloFrom, r.eloTo, 800);
    }
    el.dataset.tone = r.winner === "me" ? "good" : r.winner === "opp" ? "bad" : "";
    el.hidden = false;
    el.classList.toggle("is-quiet", !!still);
    el.classList.toggle("is-match", !!match);
    if (!still) replay(el, "is-in");
  }
  hideVerdict() {
    if (this.verdictEl) this.verdictEl.hidden = true;
    if (this.lineBtn) this.lineBtn.hidden = true;
  }

  abortRound() {
    const r = this.round;
    this.clearTimers();
    engineCancel(OPT_LANE);
    engineCancel(BOT_LANE);
    if (r && !r.winner) {
      // a round cut off by a dropped connection counts for nobody
      this.rounds = this.rounds.filter((x) => x !== r);
      this.round = null;
      this.game = null;
    }
    if (this.countEl) {
      this.countEl.hidden = true;
      this.countEl.textContent = "";
    }
    if (this.timeEl && this.timeEl.classList.contains("is-inspect")) {
      this.timeEl.classList.remove("is-inspect");
      this.timeEl.textContent = fmtTime(0);
    }
    this.clearRoundFx();
    if (this.view) {
      this.view.setRunning(false);
      this.view.setHidden(false);
    }
    if (this.oppView) this.oppView.setHidden(false);
  }

  // take every trace of a round's extras off the two boards. keep = leave the numbers as the round left them
  clearRoundFx(keep) {
    if (!this.boardWrap) return;
    if (this.fuseEl) this.fuseEl.hidden = true;
    for (const wrap of [this.boardWrap, this.oppWrap]) {
      wrap.classList.remove("is-frozen", "is-inked", "is-held", "vs-shoved");
      wrap.style.removeProperty("--anim");
      for (const t of wrap.querySelectorAll(".is-nailed")) t.classList.remove("is-nailed");
    }
    if (!keep) {
      this.view.setMods({ "mod-blind": false });
      this.oppView.setMods({ "mod-blind": false });
    }
    this.view.setRunning(false);
    this.oppView.setRunning(false);
  }

  /* ---------- grief ---------- */

  tickGrief(r, now) {
    const g = r.g;
    if (!g) return;
    if (this.griefLive(r)) {
      const before = g.charger.n;
      if (g.charger.tick(now)) {
        this.sfx("charge");
        this.renderGrief(r, before);
      }
    }
    // what was put on my board wears off
    if (g.frozenUntil && now >= g.frozenUntil) this.endMine(r, "freeze");
    if (g.inkUntil && now >= g.inkUntil) this.endMine(r, "ink");
    if (g.nailUntil && now >= g.nailUntil) this.endMine(r, "nail");
    // and what I put on theirs
    const o = r.og;
    if (o.frozenUntil && now >= o.frozenUntil) this.endTheirs(r, "freeze");
    if (o.inkUntil && now >= o.inkUntil) this.endTheirs(r, "ink");
    if (o.nailUntil && now >= o.nailUntil) this.endTheirs(r, "nail");
    if (this.bot && r.bg) this.tickBotGrief(r, now);
  }

  // spend a charge on the other board. tile is only for a nail: the one that was clicked
  fireGrief(kind, tile = 0) {
    const r = this.round;
    if (!r || r.mode !== "grief") return;
    if (!this.griefLive(r) || !r.g.charger.spend(performance.now())) {
      audio.bump();
      if (!this.griefEl.hidden) flash(this.griefEl, "vs-shake", 220);
      return;
    }
    const id = ++r.g.seq;
    r.g.sent.set(id, kind);
    this.send({ t: "g", n: r.n, k: kind, c: tile | 0, id });
    this.sfx("fire");
    if (this.prefs.fx) streak(this.griefEl.querySelector(`[data-k="${kind}"]`) || this.griefEl, this.oppWrap, toneOf(kind));
    this.renderGrief(r);
  }

  nailCell(cell) {
    const r = this.round;
    if (!r || r.mode !== "grief" || !this.oppView.board) return;
    const tile = this.oppView.board[cell];
    if (tile) this.fireGrief("nail", tile);
  }

  // a grief from the other side lands on my board, unless it cannot
  griefArrives(msg) {
    const r = this.round;
    const kind = M.griefById(msg.k);
    if (!r || msg.n !== r.n || !kind) return;
    const g = r.g;
    const answer = (ok, extra) => this.send(Object.assign({ t: "gr", n: r.n, id: msg.id | 0, ok, k: kind.id }, extra));
    if (!g || this.phase !== "racing" || r.me.status !== "solving" || r.winner || !this.game) return answer(false, { why: "over" });
    const now = performance.now();
    // nobody presses a key this often: past a dozen a second they are not answered at all
    if (now - g.askedAt > 1000) {
      g.askedAt = now;
      g.asked = 0;
    }
    if (++g.asked > 12) return;
    // more than the clock can have dealt out by now (with a second and a half for the two clocks to disagree)
    if (g.took >= M.maxEarned(g.charger.every, now - r.goAt + 1500)) return answer(false, { why: "over" });
    if (now < g.immuneUntil || (r.heldUntil && now < r.heldUntil)) {
      if (now - g.blockedAt > 400) {
        g.blockedAt = now;
        this.sfx("blocked");
        flash(this.boardWrap, "vs-blocked", 420);
      }
      return answer(false, { why: "immune" });
    }
    g.took++;
    let ms = kind.ms;
    let c = 0;
    if (kind.id === "freeze") g.frozenUntil = now + ms;
    else if (kind.id === "ink") g.inkUntil = now + ms;
    else if (kind.id === "nail") {
      c = Number.isInteger(msg.c) && msg.c > 0 && this.game.board.includes(msg.c) ? msg.c : M.nailTarget(this.game.board, r.N);
      g.nailTile = c;
      g.nailUntil = now + ms;
    } else {
      // a shove moves my tiles without it counting as moves of mine
      for (const d of M.shoveMoves(this.game.board, r.N, M.shoveCount(r.N))) E.applyMove(this.game.board, r.N, d);
      this.showShove(this.boardWrap, this.view, this.game.board, r.N);
      this.refreshTrack();
    }
    g.immuneUntil = now + ms + M.IMMUNE_MS;
    answer(true, { ms, c });
    if (kind.id === "shove") this.flushProgress(); // after the answer, so the sender sees the tiles travel
    this.wear(this.boardWrap, this.view, kind.id, c, ms);
    this.sfx(kind.id);
    if (this.prefs.fx) {
      ring(this.boardWrap, toneOf(kind.id));
      flash(this.boardWrap, "vs-jolt", 260);
    }
  }

  // the other side says what became of a grief I sent
  griefAnswered(msg) {
    const r = this.round;
    if (!r || msg.n !== r.n || !r.g || !r.g.sent.has(msg.id)) return;
    const kind = r.g.sent.get(msg.id);
    r.g.sent.delete(msg.id);
    if (!msg.ok) {
      if (msg.why === "immune") {
        // it bounced: the charge comes back
        r.g.charger.refund();
        this.sfx("blocked");
        flash(this.oppWrap, "vs-blocked", 420);
        this.renderGrief(r);
      }
      return;
    }
    const now = performance.now();
    const ms = Math.max(0, Math.min(10000, Number(msg.ms) || 0));
    const o = r.og;
    if (kind === "freeze") o.frozenUntil = now + ms;
    else if (kind === "ink") o.inkUntil = now + ms;
    else if (kind === "nail") {
      o.nailTile = msg.c | 0;
      o.nailUntil = now + ms;
    }
    this.wear(this.oppWrap, this.oppView, kind, msg.c | 0, ms);
    if (kind === "shove") {
      // their board is about to arrive rearranged: let it slide there
      this.oppWrap.style.setProperty("--anim", motion.reduced ? "0ms" : "170ms");
      clearTimeout(this.oppWrap._shove);
      this.oppWrap._shove = setTimeout(() => this.oppWrap.style.removeProperty("--anim"), 500);
    }
    this.sfx(kind);
    if (this.prefs.fx) {
      ring(this.oppWrap, toneOf(kind));
      flash(this.oppWrap, "vs-jolt", 260);
    }
  }

  // put a grief on a board for everyone to see: frost, ink or a nail (a shove shows itself as the tiles move)
  wear(wrap, view, kind, tile, ms) {
    if (kind === "freeze") wrap.classList.add("is-frozen");
    else if (kind === "ink") {
      // the ink reaches each tile at its own moment
      for (const el of view.tiles.values()) el.style.setProperty("--vs-d", Math.round(Math.random() * 180) + "ms");
      wrap.classList.add("is-inked");
    } else if (kind === "nail") {
      for (const t of wrap.querySelectorAll(".is-nailed")) t.classList.remove("is-nailed");
      const el = view.tiles.get(tile);
      if (el) {
        el.style.setProperty("--vs-ms", ms + "ms");
        replay(el, "is-nailed");
      }
    }
  }

  // tiles knocked out of line travel there in plain sight, whatever the slide speed is set to
  showShove(wrap, view, board, N) {
    wrap.style.setProperty("--anim", motion.reduced ? "0ms" : "170ms");
    view.set(board, N);
    clearTimeout(wrap._shove);
    wrap._shove = setTimeout(() => wrap.style.removeProperty("--anim"), 260);
  }

  endMine(r, kind) {
    const g = r.g;
    if (kind === "freeze") {
      g.frozenUntil = 0;
      if (this.boardWrap.classList.contains("is-frozen") && this.prefs.fx) shards(this.boardWrap, toneOf("freeze"));
      this.boardWrap.classList.remove("is-frozen");
      this.sfx("thaw");
    } else if (kind === "ink") {
      g.inkUntil = 0;
      this.boardWrap.classList.remove("is-inked");
    } else {
      const el = this.view.tiles.get(g.nailTile);
      if (el) el.classList.remove("is-nailed");
      g.nailTile = 0;
      g.nailUntil = 0;
    }
  }
  endTheirs(r, kind) {
    const o = r.og;
    if (kind === "freeze") {
      o.frozenUntil = 0;
      if (this.oppWrap.classList.contains("is-frozen") && this.prefs.fx) shards(this.oppWrap, toneOf("freeze"), { count: 14, speed: 200 });
      this.oppWrap.classList.remove("is-frozen");
    } else if (kind === "ink") {
      o.inkUntil = 0;
      this.oppWrap.classList.remove("is-inked");
    } else {
      const el = this.oppView.tiles.get(o.nailTile);
      if (el) el.classList.remove("is-nailed");
      o.nailTile = 0;
      o.nailUntil = 0;
    }
  }
  // my board is finished with: whatever was on it goes at once
  clearMyGrief(r, quiet) {
    const g = r && r.g;
    if (!g) return;
    g.frozenUntil = g.inkUntil = g.nailUntil = 0;
    g.nailTile = 0;
    this.boardWrap.classList.remove("is-frozen", "is-inked", "is-held");
    for (const t of this.boardWrap.querySelectorAll(".is-nailed")) t.classList.remove("is-nailed");
    if (!quiet) this.renderGrief(r);
  }
  clearOppGrief(r) {
    if (!this.oppWrap) return;
    const o = r && r.og;
    if (o) {
      o.frozenUntil = o.inkUntil = o.nailUntil = 0;
      o.nailTile = 0;
    }
    this.oppWrap.classList.remove("is-frozen", "is-inked", "is-held");
    for (const t of this.oppWrap.querySelectorAll(".is-nailed")) t.classList.remove("is-nailed");
  }

  // the engine's side of a grief round: it gets hit like anyone, and hits back
  botGriefed(msg) {
    const r = this.round;
    const run = r && r.botRun;
    const kind = M.griefById(msg.k);
    if (!r || !this.bot || msg.n !== r.n || !kind) return;
    const answer = (ok, extra) => this.onData(Object.assign({ t: "gr", n: r.n, id: msg.id, ok, k: kind.id }, extra));
    if (!run || !r.bg || this.phase !== "racing" || r.opp.status !== "solving" || r.winner) return answer(false, { why: "over" });
    const now = performance.now();
    const elapsed = now - r.goAt;
    if (now < r.bg.immuneUntil || (r.oppHeldUntil && now < r.oppHeldUntil)) return answer(false, { why: "immune" });
    const skill = Math.max(0, Math.min(1, (this.bot.elo - 400) / 2100));
    let ms = kind.ms;
    let c = 0;
    if (kind.id === "freeze") run.delay(ms, elapsed);
    else if (kind.id === "ink") run.delay(ms * (0.9 - 0.6 * skill), elapsed); // a strong engine half remembers the board
    else if (kind.id === "nail") {
      c = Number.isInteger(msg.c) && msg.c > 0 && run.board.includes(msg.c) ? msg.c : M.nailTarget(run.board, r.N);
      run.delay(c === run.nextTile() ? ms : 700, elapsed); // in its way it has to wait; elsewhere it only has to think
    } else {
      run.shove(M.shoveMoves(run.board, r.N, M.shoveCount(r.N)), elapsed);
      r.opp.board = run.board.slice();
      this.showShove(this.oppWrap, this.oppView, run.board, r.N);
      this.refreshTrack();
    }
    r.bg.immuneUntil = now + ms + M.IMMUNE_MS;
    answer(true, { ms, c });
  }

  tickBotGrief(r, now) {
    const b = r.bg;
    if (!this.griefLive(r)) return;
    if (b.charger.tick(now) && !b.fireAt) b.fireAt = now + 500 + Math.random() * 2200;
    if (!b.fireAt || now < b.fireAt) return;
    b.fireAt = 0;
    if (!b.charger.spend(now)) return;
    const kind = M.GRIEFS[Math.floor(Math.random() * M.GRIEFS.length)];
    if (b.charger.n) b.fireAt = now + 900 + Math.random() * 2600;
    if (this.prefs.fx) streak(this.oppWrap, this.boardWrap, toneOf(kind.id), 200);
    this.onData({ t: "g", n: r.n, k: kind.id, c: 0, id: ++b.seq });
  }

  /* ---------- optimal ---------- */

  // start the solver on the true shortest length as soon as the scramble is known: it has the whole round to finish
  optSearch(r, board, lead) {
    const o = (r.opt = { d: 0, exact: false, line: null, deadline: 0, tries: 0 });
    o.ready = new Promise((resolve) => (o.settle = resolve));
    if (r.N === 3) {
      const line = E.solve3(board.slice());
      o.d = line.length;
      o.exact = true;
      o.line = line;
      o.settle();
      return;
    }
    o.floor = E.heuristic(board, r.N); // the least it could possibly be, until the solver says more
    if (usingWorkers() === false) {
      o.later = true; // no worker on this page: the search would freeze the board, so it waits for the round to end
      return;
    }
    const budget = Math.max(4000, lead + r.rules.limit * 1000 - 1500);
    engineRun("distance", { board: board.slice(), N: r.N, timeLimit: budget }, { lane: OPT_LANE, replace: true }).then(
      (res) => this.optKnown(r, res),
      () => o.settle(),
    );
  }

  optKnown(r, res) {
    const o = r.opt;
    if (!o || !res) return;
    if (res.exact) {
      o.d = res.d;
      o.exact = true;
      if (Array.isArray(res.moves)) o.line = res.moves;
      if (this.round === r) this.send({ t: "opt", n: r.n, d: res.d, exact: true });
      if (r.row) {
        r.row.op = res.d;
        D.save();
      }
    } else if (!o.exact && res.d > o.d) o.d = res.d; // out of time: the best lower bound
    o.settle();
    if (this.round !== r) return;
    if (r.winner && this.phase === "idle") this.showVerdict(r, true);
    this.refresh();
  }

  optSolved(r, game) {
    const len = game.moves.length;
    r.opt.tries++;
    this.view.setRunning(false);
    this.view.inkWave();
    if (M.betterAttempt(len, r.me.best)) {
      const prev = r.me.best;
      r.me.best = len;
      r.me.bestAt = Math.max(1, Math.round(game.finishedAt - this.goAt));
      this.send({ t: "ob", n: r.n, m: len, ms: r.me.bestAt });
      this.bestEl.textContent = String(len);
      flash(this.bestEl, "vs-beat", 320);
      if (this.prefs.sounds) audio.better(prev ? (prev - len) / 2 : 0);
      else audio.chime();
    } else audio.chime();
    this.flushProgress();
    this.refresh();
  }

  // the same scramble again with these moves already played: how undo and start over work, solved or not
  optRebuild(moves) {
    const r = this.round;
    const game = new Game({ N: r.N, board: E.scrambleFromSeed(r.seed, r.N), seed: r.seed, mode: "seed", label: "1v1" });
    for (const m of moves) E.applyMove(game.board, r.N, m);
    game.moves = moves.slice();
    game.times = moves.map(() => 0);
    if (moves.length) {
      game.status = "running";
      game.t0 = this.goAt;
    }
    this.game = game;
    game.on((type, data) => this.onGame(game, type, data));
    this.view.clearProofed();
    this.view.setRunning(true);
    this.view.set(game.board, r.N);
    this.movesEl.textContent = String(moves.length);
    this.queueProgress();
    this.refresh();
  }
  optMine() {
    const r = this.round;
    return r && r.mode === "opt" && this.racing() ? r : null;
  }
  optUndo() {
    if (!this.optMine()) return;
    if (!this.game.moves.length) return audio.bump();
    this.optRebuild(this.game.moves.slice(0, -1));
  }
  optReset() {
    if (!this.optMine()) return;
    if (!this.game.moves.length) return audio.bump();
    this.optRebuild([]);
  }
  optLock() {
    const r = this.optMine();
    if (r) this.optStop(r);
  }

  // my part of an optimal round is over: I locked in, or the time ran out
  optStop(r) {
    if (r.me.status !== "solving") return;
    if (r.me.best != null) {
      r.me.status = "done";
      r.me.moves = r.me.best;
      r.me.ms = r.me.bestAt;
      this.send({ t: "done", n: r.n, ms: r.me.ms, m: r.me.moves });
    } else {
      r.me.status = "dnf";
      this.send({ t: "dnf", n: r.n });
    }
    this.view.setRunning(false);
    cancelAnimationFrame(this.raf);
    const o = r.opt;
    if (o.later) {
      // no worker: look for the shortest length now, briefly, with the board out of play
      o.later = false;
      engineRun("distance", { board: E.scrambleFromSeed(r.seed, r.N), N: r.N, timeLimit: 2500 }, { lane: OPT_LANE }).then(
        (res) => this.optKnown(r, res),
        () => o.settle(),
      );
    }
    this.decide();
    this.settle();
  }

  tickOpt(r, now) {
    const o = r.opt;
    const leftMs = o.deadline - now;
    if (r.me.status === "solving") {
      const sec = Math.ceil(leftMs / 1000);
      if (sec !== o.lastSec && sec <= 5 && sec > 0) {
        this.sfx("count", sec === 1);
        this.timeEl.classList.add("is-inspect");
        if (this.prefs.fx) flash(this.timeEl, "vs-beat", 320);
      }
      o.lastSec = sec;
      if (leftMs <= 0) {
        this.timeEl.textContent = clockLeft(0);
        this.timeEl.classList.remove("is-inspect");
        return this.optStop(r);
      }
    }
    // the host does not wait for ever on a guest whose clock has stalled: its last reported best stands
    if (this.role === "host" && !this.bot && r.opp.status === "solving" && leftMs < -4000) {
      if (r.opp.best) {
        r.opp.status = "done";
        r.opp.moves = r.opp.best;
        r.opp.ms = r.opp.bestAt || r.rules.limit * 1000;
      } else r.opp.status = "dnf";
      this.decide();
      this.settle();
    }
  }

  // the three lengths side by side once a round is called: the shortest there is, mine, theirs
  optBars(r, still) {
    const o = r.opt || { d: 0, exact: false };
    const rows = [
      { label: o.exact ? "shortest" : o.d ? "at least" : "shortest", n: o.d, cls: "is-opt" + (o.exact ? "" : " is-bound"), none: "still searching" },
      { label: "you", n: r.me.status === "done" ? r.me.moves : 0, cls: r.winner === "me" ? "is-win" : "", none: "no solution" },
      { label: this.oppName || "friend", n: r.opp.status === "done" ? r.opp.moves : 0, cls: r.winner === "opp" ? "is-win" : "", none: "no solution" },
    ];
    const max = Math.max(1, ...rows.map((x) => x.n));
    return h(
      "div",
      { class: "vs-optbars" + (still ? " is-still" : "") },
      rows.map((x, i) => {
        const num = h("b", { class: "tnum" }, x.n ? String(x.n) : x.none);
        if (x.n && !still) countTo(num, 0, x.n, 500 + i * 120);
        const bar = h("i", null);
        bar.style.setProperty("--w", (x.n / max).toFixed(3));
        bar.style.setProperty("--i", i);
        return h("div", { class: "vs-optrow-bar " + x.cls }, h("span", { class: "label" }, x.label), h("span", { class: "vs-optbar-track" }, bar), num);
      }),
    );
  }

  // after an optimal round: play the true shortest solution on my board
  playLine() {
    const r = this.round;
    if (!r || this.phase !== "idle" || !r.opt || !r.opt.line || this.readyMe) return;
    const line = r.opt.line;
    const board = E.scrambleFromSeed(r.seed, r.N);
    this.hideVerdict();
    this.view.clearProofed();
    this.view.set(board, r.N, { instant: true });
    this.boardWrap.style.setProperty("--anim", motion.reduced ? "0ms" : "110ms");
    this.statusEl.textContent = `The shortest solution, ${line.length} moves.`;
    let i = 0;
    const step = () => {
      if (this.round !== r || this.phase !== "idle" || this.readyMe) return this.boardWrap.style.removeProperty("--anim");
      if (i >= line.length) {
        this.boardWrap.style.removeProperty("--anim");
        this.view.inkWave();
        this.movesEl.textContent = String(line.length);
        this.later(() => {
          if (this.round === r && this.phase === "idle" && !this.readyMe) {
            this.showVerdict(r, true);
            this.refresh();
          }
        }, 1400);
        return;
      }
      E.applyMove(board, r.N, line[i++]);
      this.view.set(board, r.N);
      this.movesEl.textContent = String(i);
      this.later(step, 150);
    };
    this.later(step, 400);
  }

  // an engine's optimal round: it hands in shorter and shorter lengths on a schedule set by its strength
  async runBotOpt(r) {
    const o = r.opt;
    const limit = r.rules.limit * 1000;
    // its answer hangs on the true shortest length: give the solver a moment, but never the whole round
    await Promise.race([o.ready, new Promise((resolve) => this.later(resolve, Math.min(limit * 0.3, 12000)))]);
    if (this.round !== r || !this.bot || r.opp.status !== "solving") return;
    const floor = o.d || o.floor || E.heuristic(E.scrambleFromSeed(r.seed, r.N), r.N);
    const plan = planOptimal(this.bot, M.botLength(this.bot, r.N, floor, o.exact), limit);
    const elapsed0 = performance.now() - r.goAt;
    // anything it was due to have said by now comes straight away
    let i = 0;
    const tick = () => {
      if (this.round !== r || !this.bot || r.opp.status !== "solving") return;
      const elapsed = performance.now() - r.goAt;
      const hurry = r.me.status !== "solving"; // I have stopped: the engine does not keep me waiting
      while (i < plan.steps.length && (plan.steps[i].at <= elapsed || hurry)) {
        const s = plan.steps[i++];
        // the solver may have finished since: an engine never claims less than the true shortest
        const len = o.exact && s.len < o.d ? o.d : s.len;
        this.onData({ t: "ob", n: r.n, m: len, ms: Math.max(1, Math.round(Math.min(s.at, elapsed))) });
        r.opp.moves = len;
        if (this.oppView && !hurry) {
          this.oppView.set(E.solvedBoard(r.N), r.N);
          this.oppView.inkWave();
          this.later(() => {
            if (this.round === r && r.opp.status === "solving") {
              this.oppView.clearProofed();
              this.oppView.set(E.scrambleFromSeed(r.seed, r.N), r.N);
            }
          }, 900);
        }
      }
      if (i >= plan.steps.length && (elapsed >= plan.lockAt || hurry)) return this.onData({ t: "done", n: r.n, ms: r.opp.bestAt || Math.round(elapsed), m: r.opp.best });
      this.later(tick, 200);
    };
    this.later(tick, Math.max(0, 200 - elapsed0));
  }

  /* ---------- input ---------- */

  onKey(e) {
    if (this.phase === "lobby" || this.phase === "opening") return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const map = KEYMAP[this.s.arrowMode] || KEYMAP.tile;
    if (key in map && (key.startsWith("Arrow") || this.s.wasd)) {
      e.preventDefault();
      this.step(map[key], "key");
      return;
    }
    const r = this.round;
    const onButton = e.target && e.target.tagName === "BUTTON"; // a focused button answers Space and Enter itself
    if (r && this.phase === "racing" && r.me.status === "solving") {
      if (r.mode === "opt") {
        if (key === "z" || key === "Backspace") {
          e.preventDefault();
          return this.optUndo();
        }
        if (key === "r") {
          e.preventDefault();
          return this.optReset();
        }
        if (key === "Enter" && !onButton) {
          // a stray Enter never throws the round away: with nothing solved yet only the button hands in
          e.preventDefault();
          if (r.me.best != null) this.optLock();
          return;
        }
      } else if (r.mode === "grief") {
        const g = M.GRIEFS.find((x) => x.key === key);
        if (g) {
          e.preventDefault();
          return this.fireGrief(g.id);
        }
      }
    }
    if (key === " " || key === "Enter") {
      if (onButton) return;
      e.preventDefault();
      if (this.phase === "idle") this.pressReady();
    }
  }

  // one step of the gap, unless something is in the way: a head start being sat out, ice, a nailed tile
  step(dir, source) {
    const r = this.round;
    if (!this.racing()) return false;
    const game = this.game;
    if (game.status === "solved") return false; // an optimal attempt that is finished: undo or start over first
    const now = performance.now();
    if (r.heldUntil && now < r.heldUntil) return this.balk();
    const g = r.g;
    if (g) {
      if (now < g.frozenUntil) return this.balk();
      if (g.nailTile && now < g.nailUntil) {
        const n = E.neighbor(game.blank(), dir, game.N);
        if (n >= 0 && game.board[n] === g.nailTile) {
          const el = this.view.tiles.get(g.nailTile);
          if (el) flash(el.firstChild, "vs-shake", 220);
          audio.bump();
          return false;
        }
      }
    }
    if (!game.move(dir, { source })) {
      audio.bump();
      return false;
    }
    return true;
  }
  balk() {
    audio.bump();
    flash(this.boardWrap, "vs-shake", 220);
    return false;
  }

  // a click or a hover on a tile: slide everything between it and the gap, one step at a time
  moveCell(cell) {
    if (!this.racing()) return;
    const N = this.game.N;
    const b = this.game.blank();
    const br = Math.floor(b / N),
      bc = b % N,
      r = Math.floor(cell / N),
      c = cell % N;
    let dir = -1,
      count = 0;
    if (br === r && bc !== c) {
      dir = c > bc ? 3 : 2;
      count = Math.abs(c - bc);
    } else if (bc === c && br !== r) {
      dir = r > br ? 1 : 0;
      count = Math.abs(r - br);
    }
    if (dir < 0) return audio.bump();
    for (let i = 0; i < count; i++) if (!this.step(dir, "pointer")) break;
  }
}

// time left on an optimal round: tenths under a minute, m:ss above
// a whole number of moves from the other side, in a range a real round can reach
const whole = (v) => Number.isInteger(v) && v > 0 && v < 1e6;
// a time in ms from the other side: a real, finite, positive number or nothing
const span0 = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 864e5 ? v : 0);

function clockLeft(ms) {
  const s = Math.max(0, ms) / 1000;
  if (s < 60) return s.toFixed(1);
  const whole = Math.ceil(s);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
