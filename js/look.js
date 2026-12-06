// The forced look, a memorization: the board is shown, there is a set time to read it with every move held, and
// then the numbers go dark and the solve is on, blind. The look is always on the clock. Inclusive, the clock then
// stands at the look until the first move, so the time is the look plus the solve from that move on. Exclusive,
// the clock runs from the moment the board shows and never stops. Tiles do not light up as they come home.

/** The looks offered with one press, in seconds. 0 is off. Anything else up to MAX_LOOK can be typed. */
export const LOOKS = [0, 0.01, 0.05, 0.1, 0.5, 1, 3];
export const MAX_LOOK = 60;

/** A look in seconds as it is kept: 0 for off, else a hundredth of a second up to a minute, to two decimals. */
export function cleanLook(x) {
  const n = Math.round(Number(x) * 100) / 100;
  if (!Number.isFinite(n) || n < 0.01) return 0;
  return Math.min(MAX_LOOK, n);
}

/**
 * Looks far below anything a screen can draw: each is one frame, the least a screen can show (about 17 ms at
 * 60 Hz, 7 ms at 144 Hz). For Play and the Blind page only; a 1v1 room keeps to cleanLook, so a friend on an
 * older version never meets one.
 */
export const FRAME_LOOKS = [1e-9, 1e-6];
export const FRAME_TITLE = "One frame: the least your screen can draw";

/** The looks offered with one press on Play and the Blind page: the one-frame ones first. */
export const SOLO_LOOKS = [0, ...FRAME_LOOKS, ...LOOKS.slice(1)];

/** A look as Play keeps it: a one-frame look as it is, anything else as cleanLook keeps it. */
export function soloLook(x) {
  const n = Number(x);
  return FRAME_LOOKS.includes(n) ? n : cleanLook(n);
}

/**
 * Before a look the board stands dark this long, so the look comes out of the dark. Straight after a solve the
 * solved numbers were on screen, and a one-frame look drawn over them was lost in their after-image.
 */
export const LOOK_GAP_MS = 300;

/** A backward mask: right after a look every tile flashes a made-up number for this long, which wipes the after-image. */
export const MASK_MS = 150;

/**
 * The masks. Noise fills every tile with # marks: it wipes the after-image and plants nothing. Numbers flashes a
 * made-up number on every tile, which also plants wrong ones to fight. Kept as false (none), true (numbers, the
 * first mask there was) or "noise".
 */
export const MASKS = [
  { value: "off", label: "no mask", title: "The look ends straight into the dark" },
  { value: "noise", label: "noise mask", title: `Right after the look every tile shows # marks for ${MASK_MS / 1000} s: the after-image is wiped, and nothing is put in its place` },
  { value: "digits", label: "number mask", title: `Right after the look every tile flashes a made-up number for ${MASK_MS / 1000} s: the after-image is wiped, and wrong numbers are put in its place` },
];
/** The mask a setting asks for: null, "noise" or "digits". */
export function maskKind(v) {
  return v === "noise" ? "noise" : v ? "digits" : null;
}
/** The setting for a mask picked from MASKS. */
export function maskSetting(v) {
  return v === "noise" ? "noise" : v === "digits";
}

/** How the numbers are inked during a look: full, faint or ghost. */
export const LOOK_INKS = [
  { value: "full", label: "full", title: "The numbers at full strength" },
  { value: "faint", label: "faint", title: "The numbers faint while you look" },
  { value: "ghost", label: "ghost", title: "The numbers barely there while you look" },
];

/** The board turned while you look, back to normal for the solve. */
export const LOOK_TWISTS = [
  { value: "none", label: "as is", title: "The board as it is" },
  { value: "mirror", label: "mirrored", title: "Shown mirrored, left for right; you solve it the right way round" },
  { value: "turn", label: "upside down", title: "Shown turned half a turn; you solve it the right way up" },
];

/** "1 ns", "1 µs", "0.5 s", or "off". */
export function lookLabel(s) {
  if (s === 1e-9) return "1 ns";
  if (s === 1e-6) return "1 µs";
  return s ? `${s} s` : "off";
}

/** A look typed into a box: never off (there is a button for that), so anything too small is the shortest look. */
export function typedLook(text) {
  const n = Number(text);
  return cleanLook(Number.isFinite(n) ? Math.max(0.01, n) : 0.01);
}

/** The look a room is played under, in seconds. A sabotage round has none: it has its own look at the swap. */
export function lookOf(room) {
  return room && room.mode !== "sab" ? cleanLook(room.look) : 0;
}

/** "0.5 s look, inclusive", or "" when it is off. */
export function lookWords(look, inclusive) {
  const s = cleanLook(look);
  return s ? `${s} s look, ${inclusive ? "inclusive" : "exclusive"}` : "";
}

/** The ink a board is painted in while a look is in force: no tile lights up for being home. */
export const LOOK_INK = "single";

/**
 * Shows a board for `ms`, counted in frames the screen really draws. The board is up for at least one frame and for
 * the whole number of frames nearest to `ms`: 0.01 s on a 60 Hz screen is one frame (about 17 ms), 0.05 s is three.
 * A plain timer can fire before the board was ever drawn, or a frame late, so a look was nothing or a bit more.
 * `shown(t)` runs as the first frame with the board goes up, `done(t)` as the first frame without it does, both
 * before that frame is drawn. Returns a function that calls it all off. A tab out of sight draws nothing, so a
 * timer ends it there.
 */
export function showFor(ms, shown, done) {
  let start = 0;
  let last = 0;
  let raf = 0;
  let backup = 0;
  let over = false;
  const stop = () => {
    over = true;
    cancelAnimationFrame(raf);
    clearTimeout(backup);
  };
  const end = (t) => {
    if (over) return;
    if (!start) {
      start = t;
      shown(t);
    }
    stop();
    done(t);
  };
  const tick = (t) => {
    if (over) return;
    if (!start) {
      start = last = t;
      shown(t);
    } else {
      const frame = t - last;
      last = t;
      if (t - start + frame / 2 >= ms) return end(t);
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  backup = setTimeout(() => end(performance.now()), ms + 1000);
  return stop;
}
