// A photo lost on the way back from the phone's camera app (D-230). Attach files opens the device's own chooser, which on
// Android offers its Camera app too; while that app is in front, Android may close Mercbot's page, which then starts
// again without the photo. The page notes in this tab's session storage that a chooser is open, and forgets it when
// the chooser answers or is cancelled; a page that starts while the note is still there (left less than ten minutes
// ago) lost what was being chosen, and says so once, pointing to Take a photo, which keeps Mercbot on the screen. A photo
// the chooser gave back is noted too, until it's sent or taken away: a page that starts again first lost it as surely
// (the walk's case: it showed in the composer, then the page started again).

const KEY = "mercbot.choosingFiles";
const LOST_WITHIN_MS = 10 * 60 * 1000;

function storage() {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** The device's chooser is opening, from this page. */
export function noteChoosing(now = Date.now()) {
  try {
    storage()?.setItem(KEY, String(now));
  } catch {
    // Storage full or refused: a lost photo just isn't explained.
  }
}

/**
 * The chooser answered with these files: a photo among them is noted as waiting to be sent (`choosingDone` once it's
 * sent or taken away); with none, nothing is left noted.
 * @param {ArrayLike<{ type?: string }>} files
 */
export function choosingAnswered(files, now = Date.now()) {
  if (![...(files || [])].some((file) => /^image\//u.test(String(file.type || "")))) {
    choosingDone();
    return;
  }
  try {
    storage()?.setItem(KEY, `${now} picked`);
  } catch {
    // Storage full or refused: a lost photo just isn't explained.
  }
}

/** The chooser answered, or was cancelled; or the photo it gave was sent or taken away. */
export function choosingDone() {
  try {
    storage()?.removeItem(KEY);
  } catch {
    // Nothing kept.
  }
}

// readable-check: allow module-state - shared resource: the page's start, which is read once, whichever chat opens first
let startChecked = false;

/**
 * What this page lost as it started, once per page: "chooser" when a chooser was open on the page before it, "picked"
 * when a photo it gave waited to be sent there, else "".
 */
export function lostAtStart(now = Date.now()) {
  if (startChecked) return "";
  startChecked = true;
  const [at, kind] = String(storage()?.getItem(KEY) || "").split(" ");
  choosingDone();
  const noted = Number(at || 0);
  return noted > 0 && now - noted < LOST_WITHIN_MS ? (kind === "picked" ? "picked" : "chooser") : "";
}

/**
 * What the composer says of it: what happened, and on a phone or tablet (`touch`) Take a photo, which keeps Mercbot
 * open.
 * @param {"chooser" | "picked"} kind
 * @param {{ touch: boolean }} where
 */
export function lostNotice(kind, { touch }) {
  const why = kind === "picked" ? "Mercbot started again before it was sent." : "Your phone closed Mercbot while its camera app was open.";
  const next = touch ? "Take it with Take a photo, which keeps Mercbot open." : kind === "picked" ? "Attach it again." : "";
  return { title: "Your photo didn't arrive.", text: [why, next].filter(Boolean).join(" ") };
}
