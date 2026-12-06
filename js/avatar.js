// A player's picture. Three kinds, all square like a tile:
//   mono   the first letter of the name, set in the tile face
//   mark   a 3x3 pattern of tiles, from the set below
//   photo  a picture of your own, cropped square and kept small, on this computer only
// A mark or a letter is two words (which one, which tone), so it can be told to a friend safely.

const NS = "http://www.w3.org/2000/svg";

/** The set to pick from. Nine cells, read like a board, 1 for a tile. */
export const MARKS = {
  home: "111111110",
  ring: "111101111",
  check: "101010101",
  plus: "010111010",
  stairs: "100110111",
  snake: "110010011",
  corners: "101000101",
  slash: "001010100",
  bars: "101101101",
  tee: "111010010",
  ell: "100100111",
  dot: "000010000",
};
export const MARK_NAMES = {
  home: "solved board",
  ring: "ring",
  check: "checkers",
  plus: "plus",
  stairs: "stairs",
  snake: "snake",
  corners: "corners",
  slash: "diagonal",
  bars: "bars",
  tee: "tee",
  ell: "corner piece",
  dot: "one tile",
};

/** Tones follow the theme, so a picture never fights the page it sits on. [ground, figure, edge] */
export const TONES = {
  night: ["var(--block)", "var(--numeral)", "var(--block-edge)"],
  lamp: ["var(--spot)", "var(--spot-ink)", "var(--spot)"],
  rose: ["var(--ink-c)", "var(--paper)", "var(--ink-c)"],
  paper: ["var(--ink)", "var(--paper)", "var(--ink)"],
  line: ["var(--paper)", "var(--spot)", "var(--rule)"],
};
export const TONE_NAMES = { night: "tile", lamp: "lamp", rose: "rose", paper: "paper", line: "outline" };

export const DEFAULT_AVATAR = { k: "mono", t: "night" };
const PHOTO_SIDE = 192;
const PHOTO_MAX = 120000; // characters of data URL, far above what a 192px JPEG needs

/** Anything stored or received becomes one of the three kinds, or the default. */
export function cleanAvatar(av, { photos = true } = {}) {
  if (!av || typeof av !== "object") return { ...DEFAULT_AVATAR };
  const t = Object.prototype.hasOwnProperty.call(TONES, av.t) ? av.t : "night";
  if (av.k === "mark" && typeof av.m === "string" && Object.prototype.hasOwnProperty.call(MARKS, av.m)) return { k: "mark", m: av.m, t };
  if (photos && av.k === "photo" && typeof av.src === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(av.src) && av.src.length <= PHOTO_MAX)
    return { k: "photo", src: av.src, t };
  return { k: "mono", t };
}

/** What a friend may be told: never the photo itself, only the letter in its place. */
export function publicAvatar(av) {
  const a = cleanAvatar(av);
  return a.k === "mark" ? { k: "mark", m: a.m, t: a.t } : { k: "mono", t: a.t };
}

function svg(tag, attrs, parent) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (parent) parent.appendChild(el);
  return el;
}

/**
 * The picture as an element. `size` is its side in CSS pixels; it scales with the box it is given
 * when `size` is left out.
 */
export function avatarEl(av, name, size) {
  const a = cleanAvatar(av);
  const wrap = document.createElement("span");
  wrap.className = "avatar avatar--" + a.k;
  wrap.setAttribute("aria-hidden", "true");
  if (size) wrap.style.setProperty("--av", size + "px");
  if (a.k === "photo") {
    const img = document.createElement("img");
    img.alt = "";
    img.decoding = "async";
    img.draggable = false;
    img.src = a.src;
    wrap.appendChild(img);
    return wrap;
  }
  const [ground, figure, edge] = TONES[a.t];
  const s = svg("svg", { viewBox: "0 0 36 36", focusable: "false" }, wrap);
  svg("rect", { x: 0.5, y: 0.5, width: 35, height: 35, style: `fill:${ground};stroke:${edge}` }, s);
  if (a.k === "mark") {
    const cells = MARKS[a.m];
    // three tiles of 8 with gaps of 2, inside a margin of 4
    for (let i = 0; i < 9; i++)
      if (cells[i] === "1") svg("rect", { x: 4 + (i % 3) * 10, y: 4 + Math.floor(i / 3) * 10, width: 8, height: 8, style: `fill:${figure}` }, s);
  } else {
    const letter = (String(name || "").trim()[0] || "?").toUpperCase();
    const t = svg("text", { x: 18, y: 19, "text-anchor": "middle", "dominant-baseline": "central", class: "avatar-letter", style: `fill:${figure}` }, s);
    t.textContent = letter;
  }
  return wrap;
}

/** A picked file becomes a small square JPEG. Rejects with a plain sentence when it cannot. */
export function readPhoto(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) return reject(new Error("That file is not a picture."));
    if (file.size > 25 * 1024 * 1024) return reject(new Error("That picture is too large. Pick one under 25 MB."));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      if (!side) return reject(new Error("That picture could not be read."));
      const c = document.createElement("canvas");
      c.width = c.height = PHOTO_SIDE;
      const g = c.getContext("2d");
      g.imageSmoothingQuality = "high";
      // the middle square of the picture, whatever its shape
      g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, PHOTO_SIDE, PHOTO_SIDE);
      const src = c.toDataURL("image/jpeg", 0.86);
      if (src.length > PHOTO_MAX) return reject(new Error("That picture could not be made small enough."));
      resolve({ k: "photo", src });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That picture could not be read."));
    };
    img.src = url;
  });
}
