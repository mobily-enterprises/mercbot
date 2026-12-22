import { computed, onScopeDispose, ref, watch } from "vue";
import { useWebPlacementContext } from "@jskit-ai/shell-web/client/placement";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { useShellNavigation, useShellNavigationRuntime } from "@jskit-ai/shell-web/client/navigation/useShellNavigation";
import { chatsApi } from "@/components/mercbot/chatsApi.js";
import { chatTitle } from "@/components/mercbot/chatView.js";
import { appsAreaOf, exitLabel, exitPlace, openerOf } from "./appExit.js";
import { tellParent } from "./appEmbed.js";

/**
 * The way out, one level back (D-106, D-123, D-158): the shell's arrow in an app's bar, and in BotApp Center's, becomes a
 * close named for where it goes; Ctrl+[ does the same. In an app (`app`, its own address) it leaves the app for the
 * place it was opened from (BotApp Center, a room or chat, Files), the nearest step of JSKIT's trail outside the app; in
 * BotApp Center it leaves the apps area for the place the area was entered from; else the home's chat, through JSKIT's
 * `finish`, which replaces the open entry, so the browser's Back from where it lands never goes into the app's screens.
 * An app's screens below its top level don't claim the arrow (`closes` false, D-167): there it is the shell's Up.
 * An app kept open (`embed`, D-185, D-202) closes there instead: on its own screen above the bar it goes back to the
 * chats and stays open, on amazing mode's stage it puts the stage away (`name`, the app's, says what), still open, and
 * beside the chats it closes (the page around it decides).
 * @param {() => string} [app] The open app's address (`/w/<home>/apps/<slug>`); none in BotApp Center.
 * @param {object} [options]
 * @param {() => boolean} [options.closes] Whether the arrow is the close now; always, unless it says.
 * @param {{ mode: string, on: string, slug: string }} [options.embed] Where the app runs (appEmbed.js embedMode), and its slug
 * @param {() => string} [options.name] The app's name, once it's read
 */
export function useAppExit(app = () => "", { closes = () => true, embed = { mode: "", on: "", slug: "" }, name = () => "" } = {}) {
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
  // An app kept open names its close for what the page around it does with it.
  const embeddedLabel = () => {
    if (embed.mode !== "panel") return "";
    if (embed.on === "stage") return `Put ${name() || "the app"} away`;
    return embed.on === "layer" ? "Back to chats" : "Close";
  };
  const label = computed(() => embeddedLabel() || exitLabel(place.value, chatName.value));

  const leave = () => {
    if (embed.mode === "panel") return tellParent({ action: "close", slug: embed.slug });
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
