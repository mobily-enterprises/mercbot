import { computed, onBeforeUnmount, onMounted, reactive, watch } from "vue";
import { embeddedAddress, listenToApps } from "./appEmbed.js";

/** An app's frame's key: a new frame each time the app is opened at a screen named. */
export const frameKey = (app) => `${app.slug}:${app.asked || 0}`;

/**
 * The frames of the open apps (D-185, D-202), for the layer above the bar and the panel beside the chats:
 * each live app's frame address, set once when its frame is made (the app moves itself on from there, and a new address
 * would load it again; one that stops being live, or leaves for the other place, is forgotten, so it comes back at its
 * last screen; one opened again at a screen named, `asked`, is made again there), and the apps' messages, heard only from
 * their own frames. Each frame's key is `frameKey(app)`, so one made again is a new frame.
 * @param {{ apps: object[], live: string[], homeBase: string }} props the open apps, the slugs kept loaded, `/w/<home>`
 * @param {{ on?: string, emit: Function }} options `on` "layer" for the layer above the bar; `emit` the component's,
 *   which gets the app's close button as "hide" in the layer, which goes back to the chats and keeps it open, and as
 *   "close" (slug) beside the chats, which closes it; "go" (path) for a place in Mercbot outside the app, such as Ask Builder's
 *   chat; and "told" (slug, change) for a screen or a title
 */
export function useAppFrames(props, { on = "", emit }) {
  const sources = reactive({});
  // The `asked` each frame was made for.
  const madeFor = {};
  watch(() => [props.live, props.apps], () => {
    const here = new Map(props.apps.map((app) => [app.slug, app]));
    for (const slug of Object.keys(sources)) {
      if (!props.live.includes(slug) || !here.has(slug) || (here.get(slug).asked || 0) !== madeFor[slug]) delete sources[slug];
    }
    for (const app of props.apps) {
      if (!props.live.includes(app.slug) || sources[app.slug]) continue;
      sources[app.slug] = embeddedAddress(`${props.homeBase}${app.path}`, "panel", on);
      madeFor[app.slug] = app.asked || 0;
    }
  }, { immediate: true, deep: true });
  const framed = computed(() => props.apps.filter((app) => sources[app.slug]));

  const frames = new Map();
  const keepFrame = (slug) => (element) => (element ? frames.set(slug, element) : frames.delete(slug));
  let stopListening = () => {};
  onMounted(() => {
    stopListening = listenToApps((message, slug) => {
      if (message.action === "close") emit(on === "layer" ? "hide" : "close", slug);
      else if (message.action === "go") emit("go", message.path);
      else if (message.action === "at") emit("told", slug, { path: String(message.path || "") });
      else emit("told", slug, { name: message.name, icon: message.icon, color: message.color, picture: message.picture });
    }, () => new Map([...frames].map(([slug, element]) => [slug, element.contentWindow])));
  });
  onBeforeUnmount(() => stopListening());

  return { sources, framed, keepFrame };
}
