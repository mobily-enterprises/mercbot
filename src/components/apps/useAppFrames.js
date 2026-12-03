import { computed, onBeforeUnmount, onMounted, reactive, watch } from "vue";
import { embeddedAddress, listenToApps, tellFrame } from "./appEmbed.js";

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
 * @param {{ on?: string, emit: Function }} options `on` "layer" for the layer above the bar; `emit` the component's,
 *   which gets the app's close button as "hide" in the layer, which goes back to the chats and keeps it open, and as
 *   "close" (slug) beside the chats, which closes it; "go" (path) for a place in Mercbot outside the app, such as Ask Builder's
 *   chat; and "told" (slug, change) for a screen or a title. `shown(slug)` says whether an app's frame shows: each
 *   frame is told as that changes, and as it says it's ready, so a hidden one re-reads nothing until it shows (useLiveData).
 */
export function useAppFrames(props, { on = "", emit, shown = () => true }) {
  const sources = reactive({});
  // The `asked` each frame was made for.
  const madeFor = {};
  // The open apps and the slugs kept loaded, with the app pressed among them, as it will be once opened.
  const withPressed = () => {
    const press = props.pressed;
    if (!press) return { apps: props.apps, live: props.live };
    const apps = props.apps.map((app) => (app.slug === press.slug ? press : app));
    return { apps: apps.some((app) => app.slug === press.slug) ? apps : [...apps, press], live: [...props.live, press.slug] };
  };
  watch(() => [props.live, props.apps, props.pressed], () => {
    const { apps, live } = withPressed();
    const here = new Map(apps.map((app) => [app.slug, app]));
    for (const slug of Object.keys(sources)) {
      if (!live.includes(slug) || !here.has(slug) || (here.get(slug).asked || 0) !== madeFor[slug]) delete sources[slug];
    }
    for (const app of apps) {
      if (!live.includes(app.slug) || sources[app.slug]) continue;
      sources[app.slug] = embeddedAddress(`${props.homeBase}${app.path}`, "panel", on);
      madeFor[app.slug] = app.asked || 0;
    }
  }, { immediate: true, deep: true });
  const framed = computed(() => withPressed().apps.filter((app) => sources[app.slug]));

  const frames = new Map();
  const keepFrame = (slug) => (element) => (element ? frames.set(slug, element) : frames.delete(slug));
  const tell = (slug) => tellFrame(frames.get(slug)?.contentWindow ?? null, shown(slug));
  watch(() => framed.value.map((app) => [app.slug, shown(app.slug)]), (now, before = []) => {
    const was = new Map(before);
    for (const [slug, showing] of now) if (was.has(slug) && was.get(slug) !== showing) tell(slug);
  });
  let stopListening = () => {};
  onMounted(() => {
    stopListening = listenToApps((message, slug) => {
      if (message.action === "ready") tell(slug);
      else if (message.action === "close") emit(on === "layer" ? "hide" : "close", slug);
      else if (message.action === "go") emit("go", message.path);
      else if (message.action === "at") emit("told", slug, { path: String(message.path || "") });
      else emit("told", slug, { name: message.name, icon: message.icon, color: message.color, picture: message.picture });
    }, () => new Map([...frames].map(([slug, element]) => [slug, element.contentWindow])));
  });
  onBeforeUnmount(() => stopListening());

  return { sources, framed, keepFrame };
}
