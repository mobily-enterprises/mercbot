/**
 * What Mercbot's client code reads from the browser, each probe written once. Outside a browser, as in a test, there is
 * no window, and not every browser has every feature.
 */

/** The media query list for a query; null outside a browser or where the browser has no matchMedia. */
function pageMediaQuery(query) {
  // readable-check: allow method-probe - platform object: matchMedia exists only in a browser, and not in every one
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return null;
  }
  return window.matchMedia(query);
}

/** Whether the page matches a media query; false where the page cannot tell. */
function pageMatchesMedia(query) {
  return pageMediaQuery(query)?.matches === true;
}

/** The nearest element matching the selectors, from an event's target. */
function closestElement(target, selectors) {
  // readable-check: allow optional-call - platform object: an event's target may be the window or a text node, which have no closest()
  return target?.closest?.(selectors) || null;
}

/** Every time zone the browser can name; just UTC where it cannot list them. */
function supportedTimeZones() {
  // readable-check: allow method-probe - platform object: Intl.supportedValuesOf is missing from older browsers
  return typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : ["UTC"];
}

/** The media devices the browser lists; none where it has no device list, as on an insecure origin. */
async function pageMediaDevices() {
  // readable-check: allow optional-call - platform object: navigator.mediaDevices exists only on secure origins, and enumerateDevices not in every browser
  return await navigator.mediaDevices?.enumerateDevices?.() || [];
}

/**
 * What the person copied, as text (D-282); null where the browser has no clipboard to read (some phones' browsers, a
 * page not served over HTTPS) or refuses to read it (the person said no, or it asks only on a tap).
 */
async function copiedText() {
  // readable-check: allow method-probe - platform object: navigator.clipboard exists only on secure origins, and readText not in every browser
  if (typeof navigator.clipboard?.readText !== "function") return null;
  try {
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
}

/** The page's speech synthesis; null outside a browser or where the browser has none. */
function pageSpeechSynthesis() {
  return typeof window === "undefined" ? null : window.speechSynthesis || null;
}

/**
 * Tells `onChange(visible)` when an element scrolls in or out of view, until the returned stop is
 * called; where the browser can't tell, or outside a browser, it counts as visible.
 */
function watchElementVisible(element, onChange) {
  if (typeof IntersectionObserver === "undefined") {
    onChange(true);
    return () => {};
  }
  const observer = new IntersectionObserver((entries) => onChange(entries.some((entry) => entry.isIntersecting)));
  observer.observe(element);
  return () => observer.disconnect();
}

/** Shows `element` full screen and turns the screen sideways, where the browser can (Android); an iPhone can't, so nothing. */
function enterLandscapeFullScreen(element) {
  // readable-check: allow method-probe - platform object: element full screen and the orientation lock are missing from iPhones' browsers
  if (typeof element?.requestFullscreen !== "function" || document.fullscreenElement) return;
  const { orientation } = window.screen;
  element.requestFullscreen({ navigationUI: "hide" })
    // readable-check: allow method-probe - platform object: the orientation lock is missing from some browsers that have full screen
    .then(() => (typeof orientation?.lock === "function" ? orientation.lock("landscape") : null))
    .catch(() => {});
}

/** Leaves full screen and lets the screen turn freely again. */
function leaveLandscapeFullScreen() {
  const { orientation } = window.screen;
  // readable-check: allow method-probe - platform object: the orientation lock is missing from iPhones' browsers
  if (typeof orientation?.unlock === "function") orientation.unlock();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

/** Whether this is a phone: a touch screen whose shorter side is under 600 pixels, however it's held. */
function isPhone() {
  return pageMatchesMedia("(pointer: coarse)") && Math.min(window.screen.width, window.screen.height) < 600;
}

export {
  closestElement,
  copiedText,
  enterLandscapeFullScreen,
  isPhone,
  leaveLandscapeFullScreen,
  pageMatchesMedia,
  watchElementVisible,
  pageMediaDevices,
  pageMediaQuery,
  pageSpeechSynthesis,
  supportedTimeZones
};
