// The forced look: the board is shown, there is a set time to read it with every move held, and then the solve
// is on. The look is always on the clock. Inclusive, the clock then stands at the look until the first move, so
// the time is the look plus the solve from that move on. Exclusive, the clock runs from the moment the board
// shows and never stops, first move or not. The numbers stay on the board unless they are hidden as well; tiles
// do not light up as they come home.

/** The looks offered with one press, in seconds. 0 is off. Anything else up to MAX_LOOK can be typed. */
export const LOOKS = [0, 0.1, 0.5, 1, 3];
export const MAX_LOOK = 60;

/** A look in seconds as it is kept: 0 for off, else a tenth of a second up to a minute, to one decimal. */
export function cleanLook(x) {
  const n = Math.round(Number(x) * 10) / 10;
  if (!Number.isFinite(n) || n < 0.1) return 0;
  return Math.min(MAX_LOOK, n);
}

/** A look typed into a box: never off (there is a button for that), so anything too small is the shortest look. */
export function typedLook(text) {
  const n = Number(text);
  return cleanLook(Number.isFinite(n) ? Math.max(0.1, n) : 0.1);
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
