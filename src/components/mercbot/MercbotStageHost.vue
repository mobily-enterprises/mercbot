<script setup>
import { computed, defineAsyncComponent, defineComponent, provide, reactive, watchEffect } from "vue";
import { routeLocationKey, useRoute } from "vue-router";
import MercbotPreviewBar from "./MercbotPreviewBar.vue";
import MercbotStage from "./MercbotStage.vue";
import { STAGE_KEY, stageRoute } from "./stage.js";

// What the shell draws once, over the chat, in amazing mode (P9): the stage (MercbotStage.vue) with what's on it. BotApp
// Center (AppsHome), a table of My data (AppsTable) and the file browser (FileBrowser) it draws itself, their existing
// screens unchanged, each kept while it's away or another is on the stage (up to a few), so coming back finds the tab,
// the folder or the search as it was. A screen that reads the address (AppsTable its table) reads the shell's, with
// what the stage opened it on over it (stage.js stageRoute), so the chat's address stays as it is. A page or the live
// view, which the shell already draws with its own props and events, it takes in its slot instead; the live view, which
// is the same view minimised beside the chat, is moved onto it (a Teleport into `#mb-stage-screen`), so its screen stays
// connected. A screen on it puts another in its place (`put`, STAGE_KEY: BotApp Center's My data opening a table). An
// open app on show (plan item 24) is the shell's own frames (MercbotAppSwitcher.vue), made in `#mb-stage-app`, which
// is drawn from the start (the stage drawn out of sight until it first comes out), so a frame is never moved there and
// never reloads; shown there only while the app is what's on it.
const props = defineProps({
  open: { type: Boolean, required: true },
  // What's on it: { kind: "apps" | "data" | "files" | "page" | "live" | "app", title?, key?, props?, params?, query? }; `props`
  // the screen's own (FileBrowser's chat or bot), `params`/`query` what it reads from the address (a table's `table`).
  screen: { type: Object, default: null },
  // Where it was tapped (a box on the page), to grow from and shrink back to.
  from: { type: Object, default: null },
  // Whether it takes a history entry of its own (an open page has its own in the address already).
  entry: { type: Boolean, default: true }
});
const emit = defineEmits(["close", "ask", "put"]);
provide(STAGE_KEY, Object.freeze({ on: true, open: (screen) => emit("put", screen) }));

/** The screens it draws itself, loaded as they first come on the stage. */
const SCREENS = Object.freeze({
  apps: defineAsyncComponent(() => import("@/components/apps/AppsHome.vue")),
  data: defineAsyncComponent(() => import("@/components/apps/AppsTable.vue")),
  files: defineAsyncComponent(() => import("@/components/files/FileBrowser.vue"))
});
/** How many screens it keeps while they're away. */
const KEPT = 4;

/** The address as a screen on the stage reads it: the shell's, with `over` over it. */
const StageAddress = defineComponent({
  name: "MercbotStageAddress",
  props: { over: { type: Object, default: () => ({}) } },
  setup(address, { slots }) {
    const route = useRoute();
    const here = reactive({});
    watchEffect(() => Object.assign(here, stageRoute(route, address.over)));
    provide(routeLocationKey, here);
    return () => slots.default();
  }
});

const kind = computed(() => props.screen?.kind || "");
const drawn = computed(() => SCREENS[kind.value] || null);
const key = computed(() => props.screen?.key || `${kind.value}:${JSON.stringify(props.screen?.params || {})}:${JSON.stringify(props.screen?.props || {})}`);
const over = computed(() => ({ params: props.screen?.params, query: props.screen?.query }));
// The app on it, by its slug: a draft's preview has its bar over it (MercbotPreviewBar.vue, plan item 26).
const appSlug = computed(() => (kind.value === "app" && props.screen?.key?.startsWith("app:") ? props.screen.key.slice(4) : ""));
</script>

<template>
  <!-- An app brings its own header (its close puts the stage away, the app still open): no stage bar over it; nor while
       nothing has been on it yet, with nothing to name. -->
  <MercbotStage
    :open="open" :screen="kind" :title="screen?.title || ''" :from="from" :entry="entry" :bar="Boolean(kind) && kind !== 'app'" drawn-away
    @close="emit('close')" @ask="emit('ask', $event)"
  >
    <slot />
    <div id="mb-stage-screen" />
    <div v-show="kind === 'app'" class="mb-stage-host__apps">
      <MercbotPreviewBar :slug="appSlug" />
      <div id="mb-stage-app" class="mb-stage-host__app" />
    </div>
    <KeepAlive :max="KEPT">
      <StageAddress v-if="drawn" :key="key" :over="over">
        <component :is="drawn" v-bind="screen.props || {}" />
      </StageAddress>
    </KeepAlive>
  </MercbotStage>
</template>

<style scoped>
/* The open apps' frames (MercbotAppSwitcher's), filling what the stage shows below its bar. */
.mb-stage-host__apps {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
}

.mb-stage-host__app {
  position: relative;
  flex: 1;
  min-height: 0;
}
</style>
