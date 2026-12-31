// Small helpers shared by every module: dates, random numbers, lists and text.
// Pure functions without the DOM, so the tests (node --test) can import them.

// ---- Dates: ISO dates (2024-05-31) and epoch days (days since 1970-01-01, local time) ----

export const EpochDays = Object.freeze({
  /** The epoch day of an ISO date; null if `text` is not a valid date. */
  parse(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? ""));
    if (!m) return null;
    const year = +m[1], month = +m[2], day = +m[3];
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
    return Math.round(Date.UTC(year, month - 1, day) / 86400000);
  },
  /** The ISO date of an epoch day. */
  format(epochDay) {
    const d = new Date(epochDay * 86400000);
    return String(d.getUTCFullYear()).padStart(4, "0") + "-" +
      String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
  },
});

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Today, in the device's time zone, as an epoch day. `now` is for tests. */
export function todayEpochDay(now = new Date()) {
  return Math.round(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
}

// ---- Random numbers ----

/**
 * A seeded random number generator (mulberry32), so shuffles can be repeated in tests.
 * `next()` gives a float in [0, 1); `nextInt(n)` an integer in [0, n).
 * Without a seed it is seeded from Math.random().
 */
export function seededRandom(seed = Math.floor(Math.random() * 2 ** 32)) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, nextInt: (n) => Math.floor(next() * n) };
}

/** A shuffled copy of `list` (Fisher–Yates) using `random` from seededRandom(). */
export function shuffled(list, random = seededRandom()) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = random.nextInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The items of `list` without repeats of `key(item)`, keeping the first of each. */
export function distinctBy(list, key = (x) => x) {
  const seen = new Set();
  return list.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** `value` limited to [min, max]. */
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// ---- Text ----

/** The Unicode code points of `text`. */
export const codePoints = (text) => Array.from(String(text), (c) => c.codePointAt(0));

/** True for a Han (Chinese) character (Unicode script Han), one code point as a string or number. */
export function isHan(c) {
  const cp = typeof c === "number" ? c : String(c).codePointAt(0);
  return cp !== undefined && /\p{Script=Han}/u.test(String.fromCodePoint(cp));
}

/** The picture name of an emoji: its code points in hex joined by `-`, without FE0F (`🐴` → `1f434`,
    `🇨🇳` → `1f1e8-1f1f3`); must match emoji_file_name() in tools/build_content.py. */
export function emojiFileName(emoji) {
  return codePoints(emoji).filter((cp) => cp !== 0xfe0f).map((cp) => cp.toString(16)).join("-");
}
