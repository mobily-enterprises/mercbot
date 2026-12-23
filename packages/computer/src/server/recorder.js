// Records what the person does on the bot's computer while they teach a task. A small
// script in every page reports clicks, typed values and Enter presses; page changes come from
// Chrome itself. Values typed into password and card fields are never recorded.
//
// The script runs in an isolated world of its own, as an extension's does, and only that world has the binding it
// reports through: a page's own script can neither call it nor see it, and the events it fakes (`el.click()`,
// `dispatchEvent`) aren't trusted, so they aren't reported. What arrives is still read as untrusted: only a known kind
// with known fields, each clipped.
export const MAX_RECORDING_MS = 10 * 60 * 1000;
const MAX_EVENTS = 400;
/** The isolated world the recorder's page script runs in, beside each page's own. */
export const RECORDER_WORLD = "mercbot-recorder";
const BINDING = "__mercbotRecord";
const KINDS = new Set(["click", "input", "enter"]);
/** The fields a step keeps, each at most this long; clicks have no value. */
const FIELDS = { tag: 20, role: 40, label: 80, href: 300 };
const VALUE = 200;

const PAGE_SCRIPT = `(() => {
  if (window.__mercbotRecorder) return;
  window.__mercbotRecorder = true;
  const text = (value) => String(value || "").replace(/\\s+/g, " ").trim().slice(0, 80);
  const labelOf = (el) => text(
    el.getAttribute("aria-label") || (el.labels && el.labels[0] && el.labels[0].innerText) ||
    el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("alt") ||
    (el.tagName === "INPUT" ? "" : el.innerText) || el.getAttribute("name") || el.value
  );
  const describe = (el) => ({
    tag: el.tagName.toLowerCase(), role: el.getAttribute("role") || "", label: labelOf(el),
    href: el.href ? String(el.href).slice(0, 300) : ""
  });
  const secret = (el) => el.type === "password" ||
    /pass|otp|cvc|cvv|card|secret|token/i.test((el.name || "") + " " + (el.autocomplete || "") + " " + (el.id || ""));
  const valueOf = (el) => (secret(el)
    ? "(hidden)"
    : el.type === "checkbox" || el.type === "radio" ? String(el.checked) : String(el.value || "").slice(0, 200));
  const send = (event) => { try { __mercbotRecord(JSON.stringify(event)); } catch (error) { /* not recording */ } };
  const target = (event) => event.target && event.target.closest
    ? event.target.closest(
      "a,button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox]"
    ) || event.target
    : null;
  document.addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    const el = target(event);
    if (el && el.tagName) send({ type: "click", ...describe(el) });
  }, true);
  document.addEventListener("change", (event) => {
    if (!event.isTrusted) return;
    const el = event.target;
    if (el && "value" in el) send({ type: "input", ...describe(el), value: valueOf(el) });
  }, true);
  document.addEventListener("keydown", (event) => {
    if (!event.isTrusted) return;
    const el = event.target;
    if (event.key === "Enter" && el && el.tagName) send({ type: "enter", ...describe(el), value: "value" in el ? valueOf(el) : "" });
  }, true);
})();`;

/** A step the page script sent, as JSON: its kind and known fields, each a string clipped to its length; else null. */
function stepOf(payload) {
  let sent;
  try {
    sent = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!sent || !KINDS.has(sent.type)) return null;
  const clip = (field, length) => (typeof sent[field] === "string" ? sent[field].slice(0, length) : "");
  const step = { type: sent.type };
  for (const [field, length] of Object.entries(FIELDS)) step[field] = clip(field, length);
  if (sent.type !== "click") step.value = clip("value", VALUE);
  return step;
}

export function createRecorder() {
  let recording = null;
  const attached = new WeakSet();

  function push(event) {
    if (!recording || recording.events.length >= MAX_EVENTS) return;
    if (Date.now() - recording.startedAt > MAX_RECORDING_MS) return;
    const last = recording.events[recording.events.length - 1];
    if (event.type === "navigate" && last?.type === "navigate" && last.url === event.url) return;
    recording.events.push({ at: Math.round((Date.now() - recording.startedAt) / 1000), ...event });
  }

  /** Every tab the person uses gets the page script once; it stays quiet unless recording. */
  async function attach(page) {
    if (attached.has(page)) return;
    attached.add(page);
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame() && /^https?:/u.test(frame.url())) push({ type: "navigate", url: frame.url() });
    });
    page.on("load", () => {
      if (/^https?:/u.test(page.url())) page.title().then((title) => push({ type: "page", url: page.url(), title })).catch(() => {});
    });
    try {
      const session = await page.createCDPSession();
      session.on("Runtime.bindingCalled", ({ name, payload }) => {
        const step = name === BINDING ? stepOf(payload) : null;
        if (step) push({ ...step, url: page.url() });
      });
      await session.send("Runtime.enable");
      // Chrome runs the script on new documents only for a session with Page enabled.
      await session.send("Page.enable");
      await session.send("Runtime.addBinding", { name: BINDING, executionContextName: RECORDER_WORLD });
      // Every document from now on, and the one the tab has now.
      await session.send("Page.addScriptToEvaluateOnNewDocument", { source: PAGE_SCRIPT, worldName: RECORDER_WORLD, runImmediately: true });
    } catch {
      // A tab that closed meanwhile has nothing to record.
    }
  }

  function start(url) {
    recording = { startedAt: Date.now(), events: /^https?:/u.test(url || "") ? [{ at: 0, type: "page", url }] : [] };
  }

  function stop() {
    const done = recording;
    recording = null;
    if (!done) return null;
    return { seconds: Math.round(Math.min(Date.now() - done.startedAt, MAX_RECORDING_MS) / 1000), events: done.events };
  }

  return Object.freeze({
    attach,
    start,
    stop,
    // A recording nobody stopped keeps its computer busy for its 10 minutes at most, as it keeps nothing after them.
    get active() {
      return Boolean(recording) && Date.now() - recording.startedAt <= MAX_RECORDING_MS;
    }
  });
}
