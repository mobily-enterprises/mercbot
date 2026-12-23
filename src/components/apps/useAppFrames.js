import { computed, onBeforeUnmount, onMounted, reactive, watch } from "vue";
import { embeddedAddress, listenToApps, tellFrame, tellNewVersion } from "./appEmbed.js";
import { APP_UPDATED } from "./appsNotices.js";
import { readApps } from "./usePinnedApps.js";

/** An app's frame's key: a new frame each time the app is opened at a screen named. */
export const frameKey = (app) => `${app.slug}:${app.asked || 0}`;

/**
 * The frames of the open apps (D-185, D-202), for the layer above the bar and the panel beside the chats:
 * each live app's frame address, set once when its frame is made (the app moves itself on from there, and a new address
 * would load it again; one that stops being live, or leaves for the other place, is forgotten, so it comes back at its
 * last screen; one opened again at a screen named, `asked`, is made again there), and the apps' messages, heard only from
 * their own frames. Each frame's key is `frameKey(app)`, so one made again is a new frame. The app pressed and about to
 * open (`pressed`, useOpenApps' `pressing`) has its frame made as it's pressed, hidden, so its page loads during the
 * press; opened, it is the same app at the same address, so the same frame, and let go, its frame goes (Speed pass).
 * @param {{ apps: object[], live: string[], homeBase: string, pressed?: object | null }} props the open apps, the slugs
 *   kept loaded, `/w/<home>`, the app pressed (its entry as it will open) or none
 * @param {{ on?: string, onStage?: () => boolean, emit: Function }} options `on` "layer" for the layer above the bar;
 *   `onStage` whether that layer is on amazing mode's stage now (its frames made again there, told so: "stage"); `emit` the component's, which gets the app's close button as "hide" in the layer and on the stage, which goes back to
 *   the chats (puts the stage away) and keeps it open, and as "close" (slug) beside the chats, which closes it; Mercbot
 *   tapped in the header of an app on the stage as "ask" (slug), which also puts the stage away; "go" (path) for a place in Mercbot outside the app, such as Ask Builder's
 *   chat; and "told" (slug, change) for a screen or a title. `shown(slug)` says whether an app's frame shows: each
 *   frame is told as that changes, and as it says it's ready, so a hidden one re-reads nothing until it shows (useLiveData).
 *
 * An app's new live version (D-202, amended 2026-12-07): each frame says which live version it loaded ("version"), and
 * the home's news that an app has a newer one (APP_UPDATED, appsNotices.js) is passed to that app's frame, which reloads
 * in place, offers Reload, or, hidden with nothing typed, says "stale" and goes, to be made afresh as it shows
 * (appUpdates.js). A frame shown again reads the home's apps once, through the sidebar's shared read (readApps), so frames
 * shown together make one request; news that never came (its stream was down) keeps it on the version before no longer
 * than that.
 */
export function useAppFrames(props, { on = "", onStage = () => false, emit, shown = () => true }) {
  const where = () => (onStage() ? "stage" : on);
  const sources = reactive({});
  // The `asked` each frame was made for, and where it was told it is.
  const madeFor = {};
  const madeOn = {};
  // The live version each frame said it loaded (null for a draft's preview, or while it loads), and the newest live
  // version heard of each app.
  const loadedOf = {};
  const newest = {};
  // The frames let go as stale while hidden: made again only as their app shows or is pressed, not on any other change
  // to the open apps, such as the home's apps read again after the same news, which would load it again unseen.
  const letGo = new Set();
  // The open apps and the slugs kept loaded, with the app pressed among them, as it will be once opened.
  const withPressed = () => {
    const press = props.pressed;
    if (!press) return { apps: props.apps, live: props.live };
    const apps = props.apps.map((app) => (app.slug === press.slug ? press : app));
    return { apps: apps.some((app) => app.slug === press.slug) ? apps : [...apps, press], live: [...props.live, press.slug] };
  };
  watch(() => [where(), props.live, props.apps, props.pressed, withPressed().apps.map((app) => shown(app.slug))], () => {
    const { apps, live } = withPressed();
    const here = new Map(apps.map((app) => [app.slug, app]));
    for (const slug of Object.keys(sources)) {
      if (!live.includes(slug) || !here.has(slug) || (here.get(slug).asked || 0) !== madeFor[slug] || madeOn[slug] !== where()) forget(slug);
    }
    for (const app of apps) {
      if (!live.includes(app.slug) || sources[app.slug]) continue;
      if (letGo.has(app.slug) && !shown(app.slug) && props.pressed?.slug !== app.slug) continue;
      letGo.delete(app.slug);
      sources[app.slug] = embeddedAddress(`${props.homeBase}${app.path}`, "panel", where());
      madeFor[app.slug] = app.asked || 0;
      madeOn[app.slug] = where();
    }
  }, { immediate: true, deep: true });
  const framed = computed(() => withPressed().apps.filter((app) => sources[app.slug]));

  const frames = new Map();
  const keepFrame = (slug) => (element) => (element ? frames.set(slug, element) : frames.delete(slug));
  const windowOf = (slug) => frames.get(slug)?.contentWindow ?? null;
  const tell = (slug) => tellFrame(windowOf(slug), shown(slug));
  // A frame let go: made again, at the app's last screen, the next time the open apps change (as it shows, at the latest;
// one let go as stale, only then: `letGo`).
  function forget(slug) {
    delete sources[slug];
    delete loadedOf[slug];
  }
  // A frame on a live version older than the newest heard is told of the newest.
  function catchUp(slug) {
    const loaded = loadedOf[slug];
    if (sources[slug] && loaded && newest[slug] && newest[slug] !== loaded) tellNewVersion(windowOf(slug), newest[slug]);
  }
  // The home's news counted, so a read of its apps that started before some news never undoes it.
  let newsHeard = 0;
  const heardNews = (event) => {
    const { slug, liveVersionId } = event.detail || {};
    if (!slug || !liveVersionId) return;
    newsHeard += 1;
    newest[slug] = String(liveVersionId);
    catchUp(slug);
  };
  function readLive(slug) {
    const before = newsHeard;
    readApps().answer.then(({ apps }) => {
      const live = apps.find((app) => app.slug === slug)?.liveVersionId;
      if (before !== newsHeard || !live) return;
      newest[slug] = String(live);
      catchUp(slug);
    }, () => {});
  }
  watch(() => framed.value.map((app) => [app.slug, shown(app.slug)]), (now, before = []) => {
    const was = new Map(before);
    for (const [slug, showing] of now) {
      if (!was.has(slug) || was.get(slug) === showing) continue;
      tell(slug);
      if (showing && loadedOf[slug]) readLive(slug);
    }
  });
  let stopListening = () => {};
  onMounted(() => {
    window.addEventListener(APP_UPDATED, heardNews);
    stopListening = listenToApps((message, slug) => {
      if (message.action === "ready") tell(slug);
      else if (message.action === "version") {
        loadedOf[slug] = message.liveVersionId ? String(message.liveVersionId) : null;
        catchUp(slug);
      } else if (message.action === "stale") {
        // Shown meanwhile, it's told again, and reloads in place.
        if (shown(slug)) catchUp(slug);
        else {
          forget(slug);
          letGo.add(slug);
        }
      } else if (message.action === "close") {
        // Kept open where it shows on a screen of its own (the layer, the stage); Mercbot asked from its header on the
        // stage (`ask`) puts the stage away too, and starts the composer.
        if (message.ask === true && where() === "stage") emit("ask", slug);
        else emit(["layer", "stage"].includes(where()) ? "hide" : "close", slug);
      }
      else if (message.action === "go") emit("go", message.path);
      else if (message.action === "at") emit("told", slug, { path: String(message.path || "") });
      else emit("told", slug, { name: message.name, icon: message.icon, color: message.color, picture: message.picture });
    }, () => new Map([...frames].map(([slug, element]) => [slug, element.contentWindow])));
  });
  onBeforeUnmount(() => {
    stopListening();
    window.removeEventListener(APP_UPDATED, heardNews);
  });

  return { sources, framed, keepFrame };
}
