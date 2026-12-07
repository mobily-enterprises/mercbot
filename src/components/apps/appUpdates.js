import { onBeforeUnmount, ref, watch } from "vue";
import { followNewVersions, tellParent } from "./appEmbed.js";

// An app kept open in the bar takes its app's new live version (D-202, amended 2026-12-07). Its page around it hears of
// one (useAppFrames.js) and tells it; it never keeps showing the version before without saying so, and never throws away
// what someone is typing.

/**
 * Whether someone is in the middle of something on these screens (screen runtimes, appRuntime.js): a form with typed
 * text not saved yet (each AppForm's own entry, appSnapshot.js formOnScreen), or a dialog open (a button's, an Add form's).
 * @param {Array<{ forms?: Map<string, () => { fields: Array<{ unsaved: boolean }> }>, dialogs?: Record<string, unknown> } | null>} runtimes
 */
export function busyOn(runtimes) {
  return runtimes.some((made) => Boolean(made) && (
    Object.entries(made.dialogs || {}).some(([key, open]) => key.startsWith("dialog:") && open === true) ||
    [...(made.forms?.values() || [])].some((read) => read().fields.some((field) => field.unsaved))
  ));
}

/**
 * What an open app does with news that its app's live version is now `live`: "keep" what it has (that version already,
 * or a draft's preview, `loaded` null), "ask" with Reload when someone is typing, else "reload" in place when it shows,
 * or "drop" when it's hidden, so the page lets its frame go and it opens afresh as it shows.
 * @param {{ loaded: string | null, live: string, busy: boolean, shown: boolean }} now
 */
export function newVersionStep({ loaded, live, busy, shown }) {
  if (!loaded || loaded === live) return "keep";
  if (busy) return "ask";
  return shown ? "reload" : "drop";
}

/**
 * An app in a frame of the home's page and its app's new live versions: it says which live version it loaded (null for
 * a draft's preview, or while it loads), and when the page says there's a newer one it reloads in place, offers Reload
 * (`updated`, `reloadNow`), or has the page let it go (newVersionStep). Only in a frame (`embed.mode` "panel").
 * @param {{ embed: { mode: string, slug: string }, loadedVersion: () => string | null, busy: () => boolean,
 *   shown: () => boolean, reload: () => unknown }} app
 */
export function useNewVersions({ embed, loadedVersion, busy, shown, reload }) {
  const updated = ref(false);
  const reloadNow = () => {
    updated.value = false;
    return reload();
  };
  if (embed.mode !== "panel") return { updated, reloadNow };
  // The version it acted on, so news of it heard again changes nothing.
  let actedOn = "";
  watch(loadedVersion, (liveVersionId) => {
    if (liveVersionId) updated.value = false;
    tellParent({ action: "version", slug: embed.slug, liveVersionId: liveVersionId ? String(liveVersionId) : null });
  }, { immediate: true });
  const stop = followNewVersions((live) => {
    const loaded = loadedVersion();
    const step = live === actedOn ? "keep" : newVersionStep({ loaded: loaded ? String(loaded) : null, live, busy: busy(), shown: shown() });
    if (step === "ask") updated.value = true;
    else if (step === "reload") reloadNow();
    // Hidden, it says so each time: the page may have shown it meanwhile, and then tells it again.
    else if (step === "drop") tellParent({ action: "stale", slug: embed.slug });
    if (step === "ask" || step === "reload") actedOn = live;
  });
  onBeforeUnmount(stop);
  return { updated, reloadNow };
}
