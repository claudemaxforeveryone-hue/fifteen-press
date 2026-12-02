// Profile: who is playing, and the few numbers that say how it is going.
// One screen. Everything deeper (every stat, every solve, the full 1v1 record) is a link at the foot.
import { h, clear, toast, relDate } from "../ui.js";
import { summarize, fmtTime } from "../stats.js";
import { lineChart } from "../charts.js";
import { accountLabel } from "../account.js";
import * as D from "../versus-data.js";
import { avatarEl, cleanAvatar, readPhoto, MARKS, MARK_NAMES, TONES, TONE_NAMES } from "../avatar.js";
import { soloHistory, signed } from "../solo-rating.js";

const board = (n) => `${n}×${n}`;
const pct = (x) => Math.round(x * 100) + "%";

export class ProfileView {
  constructor(root, ctx) {
    this.root = root;
    this.ctx = ctx;
    this.store = ctx.store;
    this.picking = false;
    this.naming = false;
  }

  show() {
    this.render();
  }
  hide() {
    this.picking = this.naming = false;
  }
  onStore(e) {
    if (this.root.hidden || this.naming) return;
    if (e.type === "profile" || e.type === "solves" || e.type === "all") this.render();
  }

  get me() {
    return this.store.profile();
  }

  setAvatar(av) {
    const p = this.me;
    this.store.patchProfile(p.id, { avatar: cleanAvatar(av) });
    const vs = this.ctx.app.views.versus;
    if (vs && vs.lookChanged) vs.lookChanged();
  }

  saveName(text) {
    const name = D.cleanName(text);
    this.naming = false;
    if (name && name !== this.me.name) {
      this.store.renameProfile(this.me.id, name);
      const vs = this.ctx.app.views.versus;
      if (vs && vs.setName) vs.setName(name);
    } else this.render();
  }

  /* ---------- frame ---------- */

  render() {
    const p = this.me;
    const d = D.load();
    clear(this.root);
    this.root.append(this.head(p, d));
    if (this.picking) this.root.append(this.picker(p));
    this.root.append(this.solo(p), this.versus(d), this.boards(p, d), this.recent(d), this.foot(p));
  }

  head(p, d) {
    const since = p.created ? new Date(p.created).toLocaleDateString(undefined, { month: "long", year: "numeric" }) : "";
    const face = h(
      "button",
      {
        class: "pf-face",
        type: "button",
        tabindex: -1,
        "aria-label": "Change your picture",
        onclick: () => {
          this.picking = !this.picking;
          this.render();
        },
      },
      avatarEl(p.avatar, p.name),
    );
    let title;
    if (this.naming) {
      let saved = false;
      const input = h("input", {
        class: "pf-name-input",
        type: "text",
        maxlength: 20,
        value: p.name,
        "aria-label": "Your name",
        autocomplete: "off",
        spellcheck: false,
        onkeydown: (e) => {
          if (e.key === "Enter") input.blur();
          else if (e.key === "Escape") {
            input.value = p.name;
            input.blur();
          }
        },
        onblur: () => {
          // taking the box off the page blurs it again: the name is saved the first time only
          if (saved) return;
          saved = true;
          this.saveName(input.value);
        },
      });
      title = input;
      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
    } else {
      title = h("h1", { class: "section-title pf-name" }, p.name);
    }
    return h(
      "header",
      { class: "pf-head" },
      face,
      h(
        "div",
        { class: "pf-who" },
        title,
        h(
          "p",
          { class: "pf-meta" },
          h("span", null, accountLabel(p)),
          since ? h("span", null, "playing since " + since) : null,
          h(
            "span",
            null,
            "friend code ",
            h(
              "button",
              {
                class: "pf-code",
                type: "button",
                title: "Copy your friend link",
                onclick: () => {
                  const vs = this.ctx.app.views.versus;
                  if (vs) vs.copyFriendLink();
                },
              },
              d.fc,
            ),
          ),
        ),
        h(
          "div",
          { class: "pf-acts" },
          h(
            "button",
            {
              type: "button",
              "aria-expanded": String(this.picking),
              "aria-controls": "pf-picker",
              onclick: () => {
                this.picking = !this.picking;
                this.render();
              },
            },
            this.picking ? "done with the picture" : "change picture",
          ),
          this.naming
            ? null
            : h(
                "button",
                {
                  type: "button",
                  onclick: () => {
                    this.naming = true;
                    this.render();
                  },
                },
                "rename",
              ),
        ),
      ),
    );
  }

  /* ---------- the picture ---------- */

  picker(p) {
    const av = cleanAvatar(p.avatar);
    const pick = (next) => () => this.setAvatar({ ...next, t: next.t || av.t });
    const tile = (next, label, pressed) =>
      h("button", { class: "pf-pick", type: "button", title: label, "aria-label": label, "aria-pressed": String(pressed), onclick: pick(next) }, avatarEl({ ...next, t: av.t }, p.name));
    const file = h("input", { type: "file", accept: "image/*", hidden: true });
    file.addEventListener("change", async () => {
      const f = file.files[0];
      file.value = "";
      if (!f) return;
      try {
        const photo = await readPhoto(f);
        this.setAvatar({ ...photo, t: av.t });
      } catch (e) {
        toast(e.message || "That picture could not be read.");
      }
    });
    return h(
      "section",
      { class: "pf-picker", id: "pf-picker", "aria-label": "Your picture" },
      h(
        "div",
        { class: "pf-picker-row" },
        h("span", { class: "label" }, "picture"),
        h(
          "div",
          { class: "pf-picks" },
          av.k === "photo" ? h("button", { class: "pf-pick", type: "button", title: "Your own picture", "aria-label": "Your own picture", "aria-pressed": "true" }, avatarEl(av, p.name)) : null,
          tile({ k: "mono" }, "Your first letter", av.k === "mono"),
          Object.keys(MARKS).map((m) => tile({ k: "mark", m }, MARK_NAMES[m], av.k === "mark" && av.m === m)),
        ),
      ),
      h(
        "div",
        { class: "pf-picker-row" },
        h("span", { class: "label" }, "colour"),
        h(
          "div",
          { class: "pf-tones" },
          Object.keys(TONES).map((t) =>
            h(
              "button",
              {
                class: "pf-tone",
                type: "button",
                title: TONE_NAMES[t],
                "aria-label": TONE_NAMES[t] + " colour",
                "aria-pressed": String(av.t === t),
                style: { "--tone": TONES[t][0], "--tone-edge": TONES[t][2] },
                onclick: () => this.setAvatar({ ...av, t }),
              },
              h("i", { style: { background: TONES[t][1] } }),
            ),
          ),
        ),
      ),
      h(
        "div",
        { class: "pf-picker-row" },
        h("span", { class: "label" }, "your own"),
        h(
          "div",
          { class: "pf-own" },
          h("button", { class: "btn btn--small", type: "button", onclick: () => file.click() }, av.k === "photo" ? "Choose another picture" : "Upload a picture"),
          file,
          h("p", { class: "hint-text" }, "It stays on this computer. Friends in 1v1 see your letter or pattern, never the photo."),
        ),
      ),
    );
  }

  /* ---------- solving alone ---------- */

  solo(p) {
    const s = soloHistory(this.store.solves({ profileId: p.id, clean: true }));
    if (!s.n)
      return h(
        "section",
        { class: "pf-block" },
        h("h2", { class: "sub-title" }, "Solo"),
        h("p", { class: "hint-text pf-empty" }, "No rated solves yet."),
        h("div", null, h("a", { class: "btn btn--primary", href: "#play" }, "Solve one")),
      );
    const cell = (label, value, sub) => h("div", null, h("div", { class: "label" }, label), h("div", { class: "figure tnum" }, value), sub ? h("div", { class: "sub" }, sub) : null);
    const last = s.rows[s.rows.length - 1];
    const best = s.rows.reduce((a, b) => (b.perf > a.perf ? b : a));
    const form = s.rows.slice(-12);
    const formAvg = Math.round(form.reduce((a, b) => a + b.perf, 0) / form.length);
    const today = new Date().setHours(0, 0, 0, 0);
    const before = s.rows.filter((r) => r.date < today);
    const dayMove = before.length && before.length < s.rows.length ? s.rating - before[before.length - 1].after : null;
    const chartEl = h("div", { class: "pf-chart" });
    if (s.rows.length > 1) {
      // a long history is thinned to a few hundred points, always keeping the newest
      const every = Math.max(1, Math.ceil(s.rows.length / 300));
      const points = s.rows.map((r, i) => ({ x: i + 1, y: r.after })).filter((pt, i, all) => i % every === 0 || i === all.length - 1);
      const ys = points.map((pt) => pt.y);
      requestAnimationFrame(() => {
        if (!chartEl.isConnected) return;
        lineChart(chartEl, [{ name: "solo", color: "var(--chart-a)", points }], {
          height: 170,
          yMin: Math.floor((Math.min(...ys) - 20) / 50) * 50,
          yMax: Math.ceil((Math.max(...ys) + 20) / 50) * 50,
          xLabel: "rated solves",
          xFmt: (v) => (Number.isInteger(v) ? String(v) : ""),
          title: "Solo rating after each rated solve",
        });
      });
    }
    return h(
      "section",
      { class: "pf-block" },
      h("h2", { class: "sub-title" }, "Solo"),
      h(
        "div",
        { class: "specimen specimen--4 pf-cells", title: "A solve is rated as the 1v1 engine that would have tied it on that board. Hinted, coached and practice solves are left out." },
        cell("solo rating", s.rating, "peak " + s.peak),
        cell("last solve", last.delta == null ? "set" : signed(last.delta), `rated ${last.perf}, ${board(last.N)} in ${fmtTime(last.ms)}`),
        cell("best solve", best.perf, `${board(best.N)} in ${fmtTime(best.ms)}, ${relDate(best.date)}`),
        cell("last " + form.length, formAvg, dayMove == null ? `${s.n} rated solve${s.n === 1 ? "" : "s"}` : `${signed(dayMove)} today, ${s.n} rated`),
      ),
      s.rows.length > 1 ? chartEl : null,
    );
  }

  /* ---------- 1v1 ---------- */

  versus(d) {
    if (!d.log.length)
      return h(
        "section",
        { class: "pf-block" },
        h("h2", { class: "sub-title" }, "1v1"),
        h("p", { class: "hint-text pf-empty" }, "No rounds yet."),
        h("div", null, h("a", { class: "btn btn--primary", href: "#versus" }, "Open 1v1")),
      );
    const t = D.tally(d.log);
    const played = d.matches.w + d.matches.l;
    const cell = (label, value, sub) => h("div", null, h("div", { class: "label" }, label), h("div", { class: "figure tnum" }, value), sub ? h("div", { class: "sub" }, sub) : null);
    const chartEl = h("div", { class: "pf-chart" });
    const series = [];
    const line = (k, name, color) => {
      const pts = d.log.filter((x) => x.k === k && x.e != null).map((x, i) => ({ x: i + 1, y: x.e }));
      if (pts.length > 1) series.push({ name, color, points: [{ x: 0, y: D.START_ELO }, ...pts] });
    };
    line("f", "friends", "var(--chart-a)");
    line("e", "engines", "var(--chart-b)");
    if (series.length) {
      const ys = series.flatMap((s) => s.points.map((pt) => pt.y));
      requestAnimationFrame(() => {
        if (!chartEl.isConnected) return;
        lineChart(chartEl, series, {
          height: 170,
          yMin: Math.floor((Math.min(...ys) - 20) / 50) * 50,
          yMax: Math.ceil((Math.max(...ys) + 20) / 50) * 50,
          xLabel: "rated rounds",
          xFmt: (v) => (Number.isInteger(v) ? String(v) : ""),
          title: "Rating after each rated round",
        });
        if (series.length > 1)
          chartEl.append(h("p", { class: "hint-text pf-chartkey" }, h("span", { style: { color: "var(--chart-a)" } }, "friends"), " and ", h("span", { style: { color: "var(--chart-b)" } }, "engines")));
      });
    }
    return h(
      "section",
      { class: "pf-block" },
      h("h2", { class: "sub-title" }, "1v1"),
      h(
        "div",
        { class: "specimen specimen--4 pf-cells" },
        cell("rating vs friends", d.elo.friends, "peak " + d.peak.friends),
        cell("rating vs engines", d.elo.engine, "peak " + d.peak.engine),
        cell("matches won", [String(d.matches.w), h("small", null, "of " + played)], played ? `${d.matches.l} lost` : "none finished yet"),
        cell("rounds won", pct(t.rate), `${t.w} of ${t.n}`),
      ),
      series.length ? chartEl : null,
    );
  }

  /* ---------- by board ---------- */

  boards(p, d) {
    const solo = this.store.solves({ profileId: p.id, clean: true });
    const sizes = [...new Set([...solo.map((s) => s.N), ...d.log.filter((x) => x.md !== "l").map((x) => x.N)])].sort((a, b) => a - b);
    if (!sizes.length)
      return h(
        "section",
        { class: "pf-block" },
        h("h2", { class: "sub-title" }, "Boards"),
        h("p", { class: "hint-text pf-empty" }, "Nothing solved yet."),
      );
    const rows = sizes.map((N) => {
      const s = summarize(solo.filter((x) => x.N === N));
      const t = D.tally(d.log.filter((x) => x.N === N && x.md !== "l"));
      return { N, s, t };
    });
    const best = rows.reduce((a, b) => (b.s.count + b.t.n > a.s.count + a.t.n ? b : a));
    const time = (ms) => (ms ? fmtTime(ms) : "");
    return h(
      "section",
      { class: "pf-block" },
      h("h2", { class: "sub-title" }, "Boards"),
      h(
        "table",
        { class: "ledger pf-boards" },
        h(
          "thead",
          null,
          h("tr", null, h("th", null, "board"), h("th", { class: "tnum" }, "best"), h("th", { class: "tnum" }, "best average of 5"), h("th", { class: "tnum" }, "solves"), h("th", { class: "tnum pf-split" }, "1v1 best"), h("th", { class: "tnum" }, "1v1 rounds"), h("th", { class: "tnum" }, "won")),
        ),
        h(
          "tbody",
          null,
          rows.map((r) =>
            h(
              "tr",
              { class: r === best ? "is-main" : null },
              h("td", null, board(r.N)),
              h("td", { class: "tnum" }, time(r.s.bestTime)),
              h("td", { class: "tnum" }, time(r.s.ao5 && r.s.ao5.best)),
              h("td", { class: "tnum" }, r.s.count || ""),
              h("td", { class: "tnum pf-split" }, time(r.t.best)),
              h("td", { class: "tnum" }, r.t.n || ""),
              h("td", { class: "tnum" }, r.t.n ? pct(r.t.rate) : ""),
            ),
          ),
        ),
      ),
    );
  }

  /* ---------- lately ---------- */

  recent(d) {
    const list = D.sittings(d.log).slice(0, 6);
    if (!list.length) return null;
    const word = (s) => (s.w > s.l ? "won" : s.w < s.l ? "lost" : "level");
    return h(
      "section",
      { class: "pf-block" },
      h("h2", { class: "sub-title" }, "Recent matches"),
      h(
        "table",
        { class: "ledger pf-recent" },
        h(
          "tbody",
          null,
          list.map((s) =>
            h(
              "tr",
              null,
              h("td", null, s.name, s.kind === "e" ? h("span", { class: "tag pf-tag" }, "engine") : null),
              h("td", { class: "pf-quiet" }, s.sizes.map(board).join(", ")),
              h("td", { class: "tnum pf-score" + (s.w > s.l ? " is-won" : "") }, `${s.w} to ${s.l}`),
              h("td", { class: "pf-quiet" }, word(s)),
              h("td", { class: "tnum pf-quiet" }, relDate(s.last)),
            ),
          ),
        ),
      ),
    );
  }

  foot(p) {
    return h(
      "nav",
      { class: "pf-foot", "aria-label": "More about you" },
      h("a", { href: "#stats" }, "all stats"),
      h("a", { href: "#solves" }, "every solve"),
      h("a", { href: "#versus/stats" }, "full 1v1 record"),
      h("a", { href: "#settings" }, "settings"),
      h("button", { type: "button", onclick: () => this.ctx.app.account() }, p.handle ? "manage account" : "create account or sign in"),
    );
  }
}
