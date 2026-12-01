import { computed, onBeforeUnmount, onMounted, reactive, watch } from "vue";
import { embeddedAddress, listenToApps } from "./appEmbed.js";

/**
 * The frames of the open apps beside the chats or over them (D-185), for the computer's panel and the phone's layer:
 * each live app's frame address, set once when its frame is made (the app moves itself on from there, and a new address
 * would load it again; one that stops being live is forgotten, so it reopens at its last screen), and the apps' messages,
 * heard only from their own frames.
 * @param {{ apps: object[], live: string[], homeBase: string }} props the open apps, the slugs kept loaded, `/w/<home>`
 * @param {{ on?: string, emit: Function }} options `on` "phone" for the phone's layer; `emit` the component's, which
 *   gets the app's close button as "close" (slug) on a computer, which closes its tab, and as "hide" on a phone, which
 *   goes back to the chats and keeps it open; "go" (path) for a place in Mercbot outside the app, such as Ask Builder's
 *   chat; and "told" (slug, change) for a screen or a title
 */
export function useAppFrames(props, { on = "", emit }) {
  const sources = reactive({});
  watch(() => [props.live, props.apps], () => {
    for (const slug of Object.keys(sources)) if (!props.live.includes(slug)) delete sources[slug];
    for (const app of props.apps) {
      if (props.live.includes(app.slug) && !sources[app.slug]) sources[app.slug] = embeddedAddress(`${props.homeBase}${app.path}`, "panel", on);
    }
  }, { immediate: true, deep: true });
  const framed = computed(() => props.apps.filter((app) => sources[app.slug]));

  const frames = new Map();
  const keepFrame = (slug) => (element) => (element ? frames.set(slug, element) : frames.delete(slug));
  let stopListening = () => {};
  onMounted(() => {
    stopListening = listenToApps((message, slug) => {
      if (message.action === "close") emit(on === "phone" ? "hide" : "close", slug);
      else if (message.action === "go") emit("go", message.path);
      else if (message.action === "at") emit("told", slug, { path: String(message.path || "") });
      else emit("told", slug, { name: message.name, icon: message.icon, color: message.color, picture: message.picture });
    }, () => new Map([...frames].map(([slug, element]) => [slug, element.contentWindow])));
  });
  onBeforeUnmount(() => stopListening());

  return { sources, framed, keepFrame };
}
