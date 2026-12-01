import { computed, onScopeDispose, ref, watch } from "vue";
import { useWebPlacementContext } from "@jskit-ai/shell-web/client/placement";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { useShellNavigation, useShellNavigationRuntime } from "@jskit-ai/shell-web/client/navigation/useShellNavigation";
import { chatsApi } from "@/components/mercbot/chatsApi.js";
import { chatTitle } from "@/components/mercbot/chatView.js";
import { appsAreaOf, exitLabel, exitPlace, openerOf } from "./appExit.js";
import { tellParent } from "./appEmbed.js";

/**
 * The way out, one level back (D-106, D-123, D-158): the shell's arrow in an app's bar, and in App Center's, becomes a
 * close named for where it goes; Ctrl+[ does the same. In an app (`app`, its own address) it leaves the app for the
 * place it was opened from (App Center, a room or chat, Files), the nearest step of JSKIT's trail outside the app; in
 * App Center it leaves the apps area for the place the area was entered from; else the home's chat, through JSKIT's
 * `finish`, which replaces the open entry, so the browser's Back from where it lands never goes into the app's screens.
 * An app's screens below its top level don't claim the arrow (`closes` false, D-167): there it is the shell's Up.
 * An app kept open beside the chats or over them (`embed`, D-185) closes there instead: in the computer's panel it closes
 * the app's tab, in the phone's layer it goes back to the chats (the page around it decides), and in a window of its own
 * it closes the window.
 * @param {() => string} [app] The open app's address (`/w/<home>/apps/<slug>`); none in App Center.
 * @param {object} [options]
 * @param {() => boolean} [options.closes] Whether the arrow is the close now; always, unless it says.
 * @param {{ mode: string, on: string, slug: string }} [options.embed] Where the app runs (appEmbed.js embedMode), and its slug
 */
export function useAppExit(app = () => "", { closes = () => true, embed = { mode: "", on: "", slug: "" } } = {}) {
  const paths = usePaths();
  // The person looking, so a chat named after its people leaves them out ("Anna and Chef", not "you, Anna and Chef").
  const { context: placementContext } = useWebPlacementContext();
  const me = computed(() => String(placementContext.value?.user?.id || ""));
  const { finish } = useShellNavigation();
  const navigation = useShellNavigationRuntime();
  const { trail } = navigation;
  const home = computed(() => paths.page("/"));
  const opener = computed(() => openerOf(trail.value, app() || appsAreaOf(home.value)));
  const place = computed(() => exitPlace(opener.value, home.value));
  const chatName = ref("");
  watch(() => place.value.chatId, async (chatId) => {
    chatName.value = "";
    if (!chatId) return;
    const name = await chatsApi.get(chatId).then((answer) => (answer?.chat ? chatTitle(answer.chat, me.value) : ""), () => "");
    if (place.value.chatId === chatId) chatName.value = name;
  }, { immediate: true });
  const EMBEDDED_LABELS = { window: "Close window", panel: embed.on === "phone" ? "Back to chats" : "Close" };
  const label = computed(() => EMBEDDED_LABELS[embed.mode] || exitLabel(place.value, chatName.value));

  const leave = () => {
    if (embed.mode === "panel") return tellParent({ action: "close", slug: embed.slug });
    if (embed.mode === "window") return window.close();
    return finish(opener.value || home.value);
  };
  // The page's close (as useShellPageClose claims it), claimed while `closes` holds and given back when it stops.
  let release = null;
  const giveBack = () => {
    release?.();
    release = null;
  };
  watch(closes, (claim) => {
    if (!claim) return giveBack();
    if (!release) release = navigation.setPageClose({ label: () => String(label.value || ""), close: leave });
  }, { immediate: true });
  onScopeDispose(giveBack);
  return { label, leave };
}
