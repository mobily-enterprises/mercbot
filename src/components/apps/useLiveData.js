import { onBeforeUnmount, onMounted, unref, watch } from "vue";
import { openStream } from "@/components/mercbot/eventStream.js";
import { homePath } from "@/components/mercbot/homeApi.js";

// One stream per page, however many views are open, and only while one is: which of the home's
// tables changed (D-55), heard from any server. Shared by every view on the page.
const stream = { source: null, path: "" };
const listeners = new Set();

function closeSource() {
  stream.source?.close();
  stream.source = null;
}

function subscribe(listener) {
  const path = homePath("/apps-events");
  if (stream.source && stream.path !== path) closeSource();
  if (!stream.source) {
    // After a reconnect (its server went away), everyone catches up on what it missed (D-19).
    let connectedBefore = false;
    stream.source = openStream(path, {
      open: () => {
        if (connectedBefore) for (const each of listeners) each(null);
        connectedBefore = true;
      },
      data: (event) => {
        const { tables } = JSON.parse(event.data);
        for (const each of listeners) each(tables);
      }
    });
    stream.path = path;
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) closeSource();
  };
}

/**
 * Tables a change on this page touched that no notice tells (a draft's practice copy, D-71, sends none): every running
 * screen on the page hears them as it hears the stream, so a list beside the record that was saved reads again.
 * @param {string[]} tables
 */
export function heardOnThisPage(tables) {
  for (const each of listeners) each(tables);
}

const QUIET_MS = 1000;

/**
 * Keeps a running screen's figures current (D-55): it re-reads changed tables after a short pause,
 * and everything when the window comes back. Hidden or scrolled away (`isVisible()` false), it notes
 * what changed and catches up once it's seen again: by itself when `isVisible` reads reactive state (an app kept open
 * in a frame, told whether it shows), else through `catchUp()`.
 * @param {import("vue").Ref<import("../../types.js").ScreenRuntime | null> | import("../../types.js").ScreenRuntime} screen
 * @param {() => boolean} [isVisible]
 */
export function useLiveData(screen, isVisible = () => true) {
  const changed = new Set();
  let everything = false;
  let timer = null;
  let unsubscribe = null;

  const seen = () => !document.hidden && isVisible();
  function catchUp() {
    clearTimeout(timer);
    timer = null;
    const running = unref(screen);
    if (!running || !seen()) return;
    if (everything) running.loadAll({ quiet: true });
    else if (changed.size) running.reloadChanged([...changed]);
    everything = false;
    changed.clear();
  }
  function heard(tables) {
    if (tables) tables.forEach((table) => changed.add(table));
    else everything = true;
    timer ??= setTimeout(catchUp, QUIET_MS);
  }
  // Coming back to the tab fires both the window's focus and the page's visibilitychange: one read of everything for the
  // two, never a second straight after the first.
  let backAt = -Infinity;
  function backOnPage() {
    if (document.hidden || Date.now() - backAt < QUIET_MS) return;
    backAt = Date.now();
    everything = true;
    catchUp();
  }

  watch(isVisible, (visible) => {
    if (visible) catchUp();
  });

  onMounted(() => {
    unsubscribe = subscribe(heard);
    window.addEventListener("focus", backOnPage);
    document.addEventListener("visibilitychange", backOnPage);
  });
  onBeforeUnmount(() => {
    clearTimeout(timer);
    unsubscribe?.();
    window.removeEventListener("focus", backOnPage);
    document.removeEventListener("visibilitychange", backOnPage);
  });
  return { catchUp };
}
