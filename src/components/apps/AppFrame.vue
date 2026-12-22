<script setup>
import { computed, defineAsyncComponent, getCurrentScope, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from "vue-router";
import { useShellNavigation, useShellNavigationRuntime } from "@jskit-ai/shell-web/client/navigation/useShellNavigation";
import { useDisplay } from "vuetify";
import ShellUpButton from "@jskit-ai/shell-web/client/components/ShellUpButton";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { useShellWindowSizeClass } from "@jskit-ai/shell-web/client/composables/useShellWindowSizeClass";
import AppBarHeading from "@/components/apps/AppBarHeading.vue";
import AppNode from "@/components/apps/AppNode.vue";
import AppTheme from "@/components/apps/AppTheme.vue";
import AppCelebration from "@/components/apps/AppCelebration.vue";
import AppBotChat from "@/components/apps/AppBotChat.vue";
import { screenSnapshot } from "@/components/apps/appSnapshot.js";
import { followChatNews, offersChat } from "@/components/apps/appBotChat.js";
import MercbotConfirmDialog from "@/components/mercbot/MercbotConfirmDialog.vue";
import MercbotAvatar from "@/components/mercbot/MercbotAvatar.vue";
import MercbotPill from "@/components/mercbot/MercbotPill.vue";
import { swipeCloser } from "@/components/mercbot/layerStack.js";
import { stageAsk, stageMercbot } from "@/components/mercbot/stage.js";
import { appsApi, errorText } from "@/components/apps/appsApi.js";
import { returns, screenMemory } from "@/components/apps/screenReturns.js";
import { deviceStep, isDeviceStep } from "@/components/apps/appOpenCopyShare.js";
import { carriedEffects, createScreenRuntime, previewNotice, recordTrouble as troubleOf, removalUndo, screenLocation as addressOf, screenParams, shownField } from "@/components/apps/appRuntime.js";
import { expandApp, expandLines, suggestionsFor, useCurrencySource, useTimeZoneSource, withNamedFormulas } from "@local/apps/shared";
import { browserFunctions } from "@/components/apps/scriptFunctions.js";
import { builderLine, askBuilder as openBuilderChat } from "@/components/apps/askInChat.js";
import { useLiveData } from "@/components/apps/useLiveData.js";
import ViewActions from "@/components/apps/ViewActions.vue";
import AppNavigation from "@/components/apps/AppNavigation.vue";
import { useNavigationCompact } from "@/components/apps/useNavigationCompact.js";
import AppSettingsPage from "@/components/apps/AppSettingsPage.vue";
import AppMoreMenu from "@/components/apps/AppMoreMenu.vue";
import AppScreenPane from "@/components/apps/AppScreenPane.vue";
import AppBarActions from "@/components/apps/AppBarActions.vue";
import AppPane from "@/components/apps/AppPane.vue";
import AppAskBot from "@/components/apps/AppAskBot.vue";
import AppNeedsAi from "@/components/apps/AppNeedsAi.vue";
import AppCopyUpdate from "@/components/apps/AppCopyUpdate.vue";
import { usePointAndAsk } from "@/components/apps/usePointAndAsk.js";
import AppOpening from "@/components/apps/AppOpening.vue";
import { useAppPanes } from "@/components/apps/useAppPanes.js";
import { BAR_ICONS, COMPACT_BAR_ICONS, PANES, platformEntries } from "@/components/apps/appPanes.js";
import { MOVES, SETTINGS, belowTop, destinationOf, navigationFor, navigationKind, returnsToTop, sameScreenStep, screenAt, upInstead } from "@/components/apps/appNavigation.js";
import { useAppTrail } from "@/components/apps/useAppTrail.js";
import { useTopAppBar } from "@/components/apps/useTopAppBar.js";
import { navigationParts } from "@/components/apps/appLists.js";
import { useAppExit } from "@/components/apps/useAppExit.js";
import { followAppScreens, screenShown } from "@/components/apps/appScroll.js";
import { asksBeforeLeaving } from "@/components/apps/appExit.js";
import AppStyleArea from "@/components/apps/AppStyleArea.vue";
import { APP_LAYER_KEY, APP_SCREEN_KEY } from "@/components/apps/screenKeys.js";
import { useSnackbar } from "@/components/apps/useSnackbar.js";
import { forWhatTheyMayChange } from "@/components/apps/appReadOnly.js";
import { embedMode, followShown, keptPath, takeNotice, tellParent, withoutFramedBanner } from "@/components/apps/appEmbed.js";
import { busyOn, useNewVersions } from "@/components/apps/appUpdates.js";

// An app in its own frame (D-35): /w/<home>/apps/<app>/<screen>/<record id>. Its navigation is
// the platform's, chosen by the window (D-168): a bottom bar on a phone's main screens, a rail wider, and its Settings
// page at /apps/<app>/settings. ?version=draft previews the draft on its
// practice data (D-71): a copy of the live records where its buttons save and change things as the
// live app would, with Reset to start again from the live records and Publish for the person to decide. The shell's
// button first in its bar is the app's close, named for where it goes: one step out of the whole apps area, back to
// where the person entered it from (D-106, D-123). Below the app's top level it is the shell's Up instead (D-167). A
// button's `go` opens the next screen as a page of its own, so Up and the browser's Back return along the app's
// screens; the app's navigation, and live to draft, replace the open entry, so they never stack. An expanded window
// shows Material 3's canonical layouts (D-170, appPanes.js): a screen opened from a list beside that list, and a
// screen's supporting content in a pane beside it.
const route = useRoute();
const router = useRouter();
const { smAndDown, width: displayWidth } = useDisplay();
// Material 3's window size class (D-168): a compact window (under 600px) has the bottom bar, wider ones the rail.
const { isCompact } = useShellWindowSizeClass();
const paths = usePaths();

const home = computed(() => String(route.params.workspaceSlug || ""));
const slug = computed(() => String(route.params.slug || ""));
// Kept open, on its own screen above the bar, on amazing mode's stage or beside the chats (D-185, D-202): read once, as the
// page loads.
const embed = { ...embedMode({ search: globalThis.window?.location?.search || "" }), slug: slug.value };
// In a frame of the home's page, whose own "Test" banner shows above it: one, not two.
onMounted(() => withoutFramedBanner(embed.mode));
const version = computed(() => (route.query.version === "draft" ? "draft" : "live"));
const loaded = shallowRef(null);
const functions = shallowRef(null);
const problem = ref("");
// The app's read failed for a reason another try may mend (not a 404, nor an app with nothing published): Try again.
const retryable = ref(false);
const runtime = shallowRef(null);
// The params of the screen on show.
const shownParams = ref({});
const { snackbar, notify, timeout: snackbarTimeout } = useSnackbar();
// How long a celebration plays before it goes (D-143).
const CELEBRATION_MS = 2600;

// Back out of the app asks first (D-163; the person, 29 Nov: Back "is a hard exit from the mini-app"): a history step
// (the phone's or browser's Back) that would take the person out of the app is held, and they choose. The close in the
// bar says where it goes, so it never asks.
const askingExit = ref(false);
let popped = false;
// A screen returned to (Back, Forward or the shell's Up) comes back with the values it was left with (D-292).
const leftScreens = screenMemory();
let returning = false;
const stopListening = router.options.history.listen(() => {
  popped = true;
});
const stopForgetting = router.afterEach((to) => {
  returning = returns({ popped, historyState: globalThis.window?.history?.state });
  popped = false;
  // An embedded app tells the page around it where it is, so it reopens there (D-185): its path inside the home.
  if (embed.mode === "panel") tellParent({ action: "at", slug: embed.slug, path: keptPath(to.path.replace(/^\/w\/[^/]+/u, ""), to.query) });
});
onBeforeRouteLeave((to) => {
  const stepBack = popped;
  popped = false;
  // Kept open (D-185, D-202), a place outside the app (Ask Builder's chat, a link to a chat) opens in the chats around
  // it, and the app stays where it is; with no page around it to tell, it goes there itself.
  if (embed.mode && tellParent({ action: "go", slug: embed.slug, path: to.fullPath })) return false;
  if (embed.mode) return true;
  if (!asksBeforeLeaving({ popped: stepBack, to: to.fullPath, app: paths.page(`/apps/${slug.value}`) })) return true;
  askingExit.value = true;
  return false;
});
onBeforeUnmount(() => {
  stopListening();
  stopForgetting();
});
// With no trail the shell's Up goes to the route's declared parent, the app's own address; from a Settings screen it
// goes to the Settings page instead (D-168), never on a step back through history. A draft's preview stays one (D-71) on
// every move between its screens, Up included, as the first screen knows no ?version=draft; only Publish goes live.
let goingLive = false;
// Beside its list (list-detail, D-170) Up closes the detail: with no trail it goes to the list shown beside it.
onBeforeRouteUpdate((to, from) => {
  const sameApp = to.params.slug === from.params.slug;
  const base = paths.page(`/apps/${slug.value}`);
  const fromKey = screenAt(from.path, base);
  const up = sameApp && !popped && to.path === base;
  const toList = up && paneRuntime.value && fromKey === shownKey.value ? screenLocation(paneRuntime.value.screenKey, paneShownParams.value) : null;
  const instead = up && !toList ? upInstead(definition.value, fromKey) : null;
  const leavesDraft = sameApp && from.query.version === "draft" && to.query.version !== "draft" && !goingLive;
  // Kept open, it stays so on every move between its screens (D-185, D-202).
  const leavesEmbed = Boolean(embed.mode) && to.query.in !== embed.mode;
  if (!toList && !instead && !leavesDraft && !leavesEmbed) return true;
  const path = toList ? toList.path : instead ? `${base}/${instead}` : to.path;
  const embedQuery = leavesEmbed ? { in: embed.mode, ...(embed.on ? { on: embed.on } : {}) } : {};
  return { path, query: { ...to.query, ...(toList?.query || {}), ...(leavesDraft ? { version: "draft" } : {}), ...embedQuery }, hash: to.hash };
});
const publishing = ref(false);
const resetting = ref(false);
const details = ref(false);
// App details (D-35) are drawn, and read the app's versions and its tables' counts, once the person first opens them:
// the drawer draws its content closed too, so every open of the app read them. Their code loads with them.
const AppDetailsPanel = defineAsyncComponent(() => import("@/components/apps/AppDetailsPanel.vue"));
const detailsOpened = ref(false);
watch(details, (open) => {
  if (open) detailsOpened.value = true;
});

// The app as it runs: its records pieces as the parts they stand for (library.js), as the server runs them.
// What the person may only read offers them no change (D-138, appReadOnly.js), and its navigation holds only the items
// for them (their role in the home, `me.role`: appNavigation.js navigationFor).
const definition = computed(() => navigationFor(
  forWhatTheyMayChange(expandApp(loaded.value?.definition, loaded.value?.tables || []), loaded.value?.tables || []),
  loaded.value?.me ?? null
));
// A view on its own page (D-55): live, with what people do with a view instead of an app's tools.
const isView = computed(() => loaded.value?.app?.kind === "view");
// The catch-all arrives as one string ("person/12") or a list, depending on the route.
const pathParts = computed(() => [].concat(route.params.path || []).flatMap((part) => String(part).split("/")).filter(Boolean).map(decodeURIComponent));
// The Settings page (D-168) is the platform's: a definition's own screen of that name, from before the save check
// refused one, stays its own.
const screenKey = computed(() => {
  const first = pathParts.value[0];
  if (definition.value?.screens?.[first]) return first;
  return first === SETTINGS ? SETTINGS : definition.value?.home;
});
// A screen as it runs: its line items as the parts they stand for (lines.js), as the server runs it.
const screen = computed(() => expandLines(definition.value?.screens?.[screenKey.value]));
// The everyday screens are the navigation; those marked settings are listed on the Settings page (D-165, D-168).
const navigation = computed(() => navigationParts(definition.value?.navigation?.items || []));

// A screen's address in this app; a draft preview stays a draft preview.
function screenLocation(key, params = {}) {
  const location = addressOf(definition.value?.screens, paths.page(`/apps/${slug.value}`), key, params);
  return { ...location, query: { ...location.query, ...(version.value === "draft" ? { version: "draft" } : {}) } };
}

// The bar's one leading control is the shell's (D-167): on the app's main screens the app's close, named for where it
// goes (D-106, D-123); on Settings, its screens and below (D-168) the shell's Up, along JSKIT's trail, else to the route's
// parent, the app's first screen, or from a Settings screen to Settings (the guard above); the bar then shows the title.
// It is the shown screen's (D-161), so it never says where the person isn't yet; `shownPage` is a page on show with no
// screen runtime (the Settings page, or a screen the app doesn't have).
const shownPage = ref(null);
const shownKey = computed(() => runtime.value?.screenKey ?? shownPage.value ?? screenKey.value);
const settingsShown = computed(() => Boolean(loaded.value?.definition) && shownKey.value === SETTINGS && !definition.value?.screens?.[SETTINGS]);
const below = computed(() => (settingsShown.value || Boolean(runtime.value?.screen ?? screen.value)) && belowTop(definition.value, shownKey.value));
const { label: exitWords, leave } = useAppExit(() => paths.page(`/apps/${slug.value}`), { closes: () => !below.value, embed, name: () => loaded.value?.app?.name || "" });
// On amazing mode's stage its header is the stage's one bar (MercbotStage.vue draws none over it): its close puts the
// stage away, the app still open ("Put Study away"); Mercbot rides at its end, a tap asking him about the app as his
// corner on the stage's bar does (the page around it puts the stage away and starts the composer); and a swipe down the
// header puts the stage away, as a swipe down the stage's bar does (layerStack.js swipeCloser, its close this one's).
const onStage = embed.on === "stage";
const stageAsking = computed(() => stageAsk("app", loaded.value?.app?.name || ""));
const mercbot = onStage ? stageMercbot() : null;
const askMercbot = () => tellParent({ action: "close", slug: embed.slug, ask: true });
const stageSwipe = swipeCloser({ closeTop: leave });

// A note left for this app's next load, such as its template's draft just installed (appEmbed.js leaveNotice).
const notice = takeNotice(slug.value);
if (notice) notify(notice.text, notice.color);

// Changes in connected apps a button asked for that the person's approval rules ask about (D-136): confirmed one at a
// time, then made as them.
const confirming = ref([]);
const askingConfirm = computed({
  get: () => confirming.value.length > 0,
  set: (open) => {
    if (!open) confirming.value = confirming.value.slice(1);
  }
});
async function confirmConnected() {
  const { id } = confirming.value[0];
  try {
    notify((await appsApi.confirmConnected(slug.value, id)).done);
  } catch (error) {
    onError(error);
  }
}

// A button's celebration (D-143): its words and confetti over the app's area, for as long as they play.
const celebration = ref(null);
let celebrationTimer = null;
function celebrate(message) {
  clearTimeout(celebrationTimer);
  celebration.value = { message, key: (celebration.value?.key ?? 0) + 1 };
  celebrationTimer = setTimeout(() => (celebration.value = null), CELEBRATION_MS);
}

// The last thing the app said (a button's message or celebration), which its chat's next message carries (D-147) while
// the person is still on the screen it was said on: the one its button left them on (a Finish's go to its lesson), never
// a screen they moved to after, where a lesson's "4 of 4 right" would read as the next lesson's score.
const lastSaid = ref("");
// Whether the button that said it is moving the person on to another screen, so the next move is to the one it was said
// on; a go to the screen already open changes no address, so the next move is the person's own.
let saidWithMove = false;
function movedOn() {
  if (saidWithMove) saidWithMove = false;
  else lastSaid.value = "";
}
/** What a button of the screen runtime `made` asks for after it ran: its values and dialogs are that screen's. */
const { finish: finishScreen } = useShellNavigation();
const { trail: shellTrail } = useShellNavigationRuntime();
function moveTo(screen, target, made) {
  if (made === paneRuntime.value) return router[MOVES.navigation](target);
  if (returnsToTop(shellTrail.value.at(-1), target, (location) => router.resolve(location))) return finishScreen(target);
  // The same screen with other params (a quiz's next question) steps through it in place, so the steps never stack.
  return router[sameScreenStep(shownKey.value, screen) ? MOVES.navigation : MOVES.go](target);
}
function carryOut(result, made) {
  // A refusal its script marked keeps the button's dialog open, its words said as a failure (appRuntime.js carriedEffects).
  const { effects, refused } = carriedEffects(result);
  for (const effect of effects) {
    if (effect.notify || effect.celebrate) {
      lastSaid.value = String(effect.notify || effect.celebrate);
      const go = effects.find((each) => each.go)?.go;
      saidWithMove = Boolean(go) && screenLocation(go.screen, go.params).path !== route.fullPath.split("?")[0];
    }
    if (effect.confirmConnected) confirming.value = [...confirming.value, effect.confirmConnected];
    // A go opens another screen as the shell's next page (D-167), so its Up and the browser's Back come back here; from
    // the list beside a detail (D-170) it shows another of its items in the detail's place, so Up still closes it. A go
    // back to the screen the person came from (a quiz's Finish to its lesson) leaves this one, so Up goes on from there.
    else if (effect.go) moveTo(effect.go.screen, screenLocation(effect.go.screen, effect.go.params), made);
    else if (effect.notify) notify(effect.notify, refused ? "error" : undefined, undoing(removalUndo(result, { tableNamed: made.tableNamed })));
    else if (effect.celebrate !== undefined) celebrate(effect.celebrate);
    else if (effect.set) made.state[effect.set.state] = effect.set.value;
    else if (effect.openDialog) made.openDialog(effect.openDialog, effect.row ?? null);
    else if (effect.closeDialog) made.dialogs[`dialog:${effect.closeDialog}`] = false;
    // An address opened, words copied or shared on the person's device (D-334), and what that says, if anything.
    else if (isDeviceStep(effect)) deviceStep(effect).then((said) => said && notify(said.words, said.colour), onError);
  }
  const notice = previewNotice(result);
  if (notice) notify(notice);
}
const onError = (error) => notify(errorText(error, "That didn't work. Try again."), "error");
// Undo in the snackbar for a removal that can be brought back (D-232): pressed, the snackbar goes; one that fails says so.
const undoing = (undo) => (undo ? { label: undo.label, run: () => { snackbar.open = false; undo.run().catch(onError); } } : null);

// After a restore or a saved change: the app is read again and its screen opens afresh.
const reopenApp = () => loadApp().then(openScreen);

// A newer read wins (D-161): the answer for an app or version left meanwhile is dropped, never shown over the next one's.
let appReads = 0;
async function loadApp() {
  const turn = ++appReads;
  problem.value = "";
  retryable.value = false;
  loaded.value = null;
  try {
    const next = await appsApi.get(slug.value, version.value);
    if (turn !== appReads) return;
    // The app's named formulas (D-78) and script functions, callable from its formulas; made while another read may start.
    const scripts = await browserFunctions(next.functions).catch(() => null);
    if (turn !== appReads) return;
    functions.value = withNamedFormulas(next.definition?.formulas, scripts);
    // "Today" in the app's formulas is in the home's time zone (D-140).
    useTimeZoneSource(() => next.timeZone || "UTC");
    // Its money shows in the home's currency ("€1,234.56"), bare while the home has none.
    useCurrencySource(() => next.currency || null);
    loaded.value = next;
    // The page around an embedded app shows its name and icon in the bar and beside the chats (D-185, D-202).
    if (embed.mode === "panel" && next.app) {
      tellParent({ action: "title", slug: embed.slug, name: next.app.name, icon: next.app.icon || "", color: next.app.color || "", picture: next.app.picture || "" });
    }
    if (!loaded.value.definition) {
      problem.value = version.value === "draft" ? "This app has no draft." : "This app hasn't been published yet.";
    }
  } catch (error) {
    if (turn !== appReads) return;
    // An address that answers 404 may have been an app or a view; it says neither as a guess. Any other refusal says the
    // server's own words, and a failure that may pass offers Try again.
    if (error?.status === 404) problem.value = "There's no app or view at this address in this home. An app may have been removed, or a view retired.";
    else {
      problem.value = errorText(error, "This app couldn't load.");
      retryable.value = true;
    }
  }
}

let stopFollowing = null;
// The frame's own scope: a screen's watcher of its values starts in it after the screen's reads (openScreen), so it stops
// when the frame goes, and leaving the app ends its reads too.
const frameScope = getCurrentScope();
onBeforeUnmount(() => {
  opening += 1;
  stopFollowing?.();
  stopFollowing = null;
  runtime.value?.stop();
});
// Each screen runtime starts the screen's parts again, after Reset too: a view on it reads through a runtime of its
// own, which stopped with the one before.
const runs = ref(0);
// Moving to another screen (D-161): the screen on show stays until the next one's first answers are all in, then the
// next one shows, whole, at once: no skeletons and empty values flashing between them. `switching` shows a thin
// progress line while that takes long enough to notice. A newer move wins: an older one still reading is dropped.
const switching = ref(false);
let opening = 0;
// The screens still reading their first answers (openScreen), not yet on show.
let stillOpening = [];
/** A screen of the app as it runs, whose buttons' effects are its own. */
function screenRuntime(key, params, values = null) {
  const made = createScreenRuntime({ slug: slug.value, version: version.value, tables: loaded.value.tables, screen: expandLines(definition.value.screens[key]), screens: definition.value.screens, screenKey: key, params, onEffects: (result) => carryOut(result, made), onError, functions: functions.value, me: loaded.value.me ?? null, people: loaded.value.people ?? [], values });
  return made;
}
/** A screen's runtime, with the values it was left with when this move returns to it (D-292). */
const returnedRuntime = (key, params) => screenRuntime(key, params, returning ? leftScreens.returnTo(key, params) : null);
/**
 * The screen on show and the list beside it, but those `staying`, read nothing more, even what they were still waiting
 * for, and are kept as they were left, so a return to them gives their values back (D-292).
 */
function leaveShown(staying = []) {
  for (const [before, params] of [[runtime.value, shownParams.value], [paneRuntime.value, paneShownParams.value]]) {
    if (!before || staying.includes(before)) continue;
    leftScreens.leave(before.screenKey, params, before.state);
    before.stop();
  }
}
/**
 * Shows the screen the address names. `resized`: the window crossed the expanded width, and the screen on show stays the
 * same screen, its runtime and parts as they are, so a dialog open on it (an add form) stays open with what was typed;
 * only the list pane beside it comes or goes.
 */
async function openScreen({ resized = false } = {}) {
  const turn = ++opening;
  stopFollowing?.();
  stopFollowing = null;
  if (!screen.value) {
    leaveShown();
    runtime.value = null;
    closePane();
    shownPage.value = screenKey.value;
    switching.value = false;
    nextTick(screenShown);
    return;
  }
  const key = screenKey.value;
  const params = screenParams(definition.value.screens, key, pathParts.value, route.query);
  // Up from a detail to the list beside it shows that list's own runtime, as it is: nothing reads again (D-161).
  const same = resized && runtime.value?.screenKey === key && JSON.stringify(shownParams.value || {}) === JSON.stringify(params || {}) ? runtime.value : null;
  const kept = same || paneShowing(key, params);
  // Returned to, the screen and the list beside it start with the values they were left with (`returnedRuntime`).
  const next = kept || returnedRuntime(key, params);
  const pane = paneFor(key, params);
  returning = false;
  stillOpening = [kept ? null : next, pane?.fresh ? pane.made : null].filter(Boolean);
  switching.value = Boolean(runtime.value);
  await Promise.all([kept ? null : next.loadAll(), pane?.fresh ? pane.made.loadAll() : null]);
  if (turn !== opening) {
    if (!kept) next.stop();
    if (pane?.fresh) pane.made.stop();
    return;
  }
  stillOpening = [];
  // The screens before these read nothing more, even what they were still waiting for, and are kept as they were left,
  // the list beside a detail too (D-292).
  leaveShown([next, pane?.made]);
  if (paneRuntime.value === next) showPane(null);
  showPane(pane);
  runtime.value = next;
  shownParams.value = params;
  shownPage.value = null;
  switching.value = false;
  stopFollowing = frameScope.run(() => next.followState());
  if (same) return;
  runs.value += 1;
  // The page stays where it was until now, and shows the new screen from its top (appScroll.js).
  nextTick(screenShown);
}
// The page's scroll on a move between this app's screens waits for the next screen (appScroll.js).
watch(slug, (name) => followAppScreens(name ? paths.page(`/apps/${name}`) : null), { immediate: true });
onBeforeUnmount(() => followAppScreens(null));

watch(() => route.fullPath, (next, previous) => {
  if (next.split("?")[0] === previous?.split("?")[0]) return;
  movedOn();
  if (slug.value && loaded.value) openScreen();
});

provide(APP_SCREEN_KEY, new Proxy({}, { get: (_target, key) => runtime.value?.[key] }));
// Whether the app shows: kept open in a frame of the home's page, the page says so (appEmbed.js followShown); hidden
// behind another app or the chats, it re-reads nothing, and catches up with what changed as it shows again (Speed pass).
const shownHere = ref(true);
if (embed.mode === "panel") {
  const stopFollowing = followShown((shown) => {
    shownHere.value = shown;
  });
  onBeforeUnmount(stopFollowing);
}
const shownNow = () => shownHere.value;
// Every running screen, an app's as a view's, re-reads what changed in the home's tables (D-55, D-144): a job, a bot or
// someone else's change shows without reloading.
useLiveData(computed(() => runtime.value), shownNow);

// Where the person is (D-168): the destination a screen belongs to, by JSKIT's trail of this app's screens, which the
// rail and the More menu's Settings show.
const trailKeys = useAppTrail(() => paths.page(`/apps/${slug.value}`), () => definition.value?.home);
const destination = computed(() => destinationOf(definition.value, shownKey.value, trailKeys.value));
// The bar or the rail by the window the person sees, the home's in a frame of its page (AppNavigation's own choice).
const navigationCompact = useNavigationCompact();
const navKind = computed(() => navigationKind(definition.value, shownKey.value, navigationCompact.value));
// A screen's floating parts (its FAB) sit in a layer over the window, outside the app's area, whose CSS fence would hold
// them to the area (D-168); it says where they keep clear of: the phone's bottom bar and the open chat.
const layer = ref(null);
provide(APP_LAYER_KEY, layer);
const bar = ref(null);
const { scrolled, height: barHeight } = useTopAppBar(bar);

// Ask Builder (D-35, D-41): opens the app's chat with the Builder, public and named after the app, with a first line
// saying which screen and (with Point and ask) part this is about, ready to finish and send. Every home has a Builder
// (D-169), so there's always one to ask.
async function askBuilder(part = null, about = "") {
  point(false);
  const line = builderLine({ app: loaded.value.app.name, screen: screenTitle.value, part, about });
  await openBuilderChat(router, { chat: paths.page("/"), appSlug: slug.value, line })
    .catch((error) => notify(errorText(error, "The app's chat with the Builder couldn't open. Try again."), "error"));
}

// Point and ask (D-41): a click on a part asks the Builder about it.
const { pointing, highlight, onPointMove, onPointClick, point } = usePointAndAsk(askBuilder);
// A phone's overflow menu ends with the platform's entries: the Settings page where no rail has it, then Ask the Builder,
// Point and ask and App details; on a record's page, after the screen's own actions (AppBarActions), so the bar has one.
const platformMenu = computed(() => platformEntries({
  settings: navigation.value.settings.length && navKind.value !== "rail" ? screenLocation(SETTINGS) : null,
  settingsCurrent: destination.value === SETTINGS,
  pointing: pointing.value,
  ask: () => askBuilder(),
  point: () => point(),
  details: () => {
    details.value = !details.value;
  }
}));

// The app's chat (D-147): the person's own chat with the app's bot (its own, else the home's main bot), beside the app,
// on the live app only (a draft's preview has the Builder's). ?chat=1 opens with it open, as the chats list's row does.
// Each message carries what's on screen now, the screen's typed text included (appSnapshot.js).
const appBot = computed(() => loaded.value?.bot || null);
const chatShown = computed(() => offersChat(loaded.value, version.value));
const chatting = ref(route.query.chat === "1");
// The button's unread dot: the person's chat with the bot has something they haven't read (a job's "Lesson 4 is
// ready"), as the app was read, then as the home's event stream tells; opening the chat reads it.
const chatNews = ref(null);
watch(() => loaded.value?.botChat, (news) => {
  chatNews.value = news ? { ...news } : null;
});
watch(chatting, (open) => {
  if (open && chatNews.value) chatNews.value = { ...chatNews.value, unread: false };
});
let stopNews = null;
watch(chatShown, (shown) => {
  if (!shown || stopNews) return;
  stopNews = followChatNews((chatId) => {
    if (!chatting.value && chatNews.value?.chatId === chatId) chatNews.value = { ...chatNews.value, unread: true };
  });
}, { immediate: true });
onBeforeUnmount(() => stopNews?.());
const mainArea = ref(null);
const CHAT_WIDTH = 400;
const chatWidth = computed(() => (smAndDown.value ? displayWidth.value : CHAT_WIDTH));
// A screen's title: its own (D-167: words, or a formula of its records, once they're read), else its navigation label,
// else its key in words; the Settings page's is "Settings" (D-168).
const screenTitle = computed(() => {
  if (settingsShown.value) return "Settings";
  const words = String(shownKey.value || "").replace(/[_-]+/gu, " ");
  const title = runtime.value?.screen?.title;
  const own = title === undefined ? null : shownField(runtime.value, title) ?? runtime.value.evaluate(title);
  if (own !== null && own !== undefined && String(own).trim()) return String(own);
  return (definition.value?.navigation?.items || []).find((item) => item.screen === shownKey.value)?.label || `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
});
// A record the screen shows that couldn't be read: said over its parts, which would show "Not set", with Try again when
// its read failed, which reads it again (pending until it answers).
const recordTrouble = computed(() => (runtime.value ? troubleOf(runtime.value.screen, runtime.value.attention) : []));
const retryingRecords = computed(() => recordTrouble.value.some((trouble) => trouble.retry.some((name) => runtime.value?.loading.has(name))));
function retryRecords(names) {
  for (const name of names) runtime.value?.load(name);
}
// The bar's title (D-167): the shown screen's, below the top level, once it shows; none over a problem.
const barTitle = computed(() => (below.value && (runtime.value || settingsShown.value) && !problem.value ? screenTitle.value : ""));
// Material 3's canonical layouts (D-170): a detail beside its list and a screen's supporting content beside it on an
// expanded window, by the width the app's area has beside the open chat; the screen's bar actions; the snackbars' place.
const {
  paneRuntime, paneShownParams, paneRuns, paneFor, paneShowing, showPane, closePane, expanded, listWidth, shownParts, supporting,
  supportingBeside, supportingLabel, barActionsPart, reading, hasFab, paneParts, paneTitle, paneFabRight, snackbarLift
} = useAppPanes({
  definition,
  runtime,
  shownParams,
  areaWidth: computed(() => displayWidth.value - (chatShown.value && chatting.value && !smAndDown.value ? CHAT_WIDTH : 0)),
  displayWidth,
  navKind,
  trail: trailKeys,
  scope: frameScope,
  create: returnedRuntime
});
useLiveData(computed(() => paneRuntime.value), shownNow);
// Kept open, its app's new live version (D-202, amended 2026-12-07): it reloads in place at the same screen; while
// something is being typed it offers Reload instead (`newVersion`); hidden behind another app, its frame goes and opens
// afresh as it shows (appUpdates.js). A draft's preview stays as it is.
const { updated: newVersion, reloadNow } = useNewVersions({
  embed,
  loadedVersion: () => (version.value === "live" ? loaded.value?.version?.id ?? null : null),
  busy: () => busyOn([runtime.value, paneRuntime.value]),
  shown: shownNow,
  reload: reopenApp
});
// The list pane's own layer, where its FAB floats at the pane's foot.
const paneLayer = ref(null);
// A resize across the expanded width shows the list beside the detail, or the detail alone, without a reload (D-161).
watch(expanded, () => {
  if (runtime.value) openScreen({ resized: true });
});
// An address without an app is the one leaving it (Back to a chat or a page): this view is going,
// and asks nothing of an app with no name, even when the app it was loading answers after that.
watch([slug, version], async ([name]) => {
  if (!name) return;
  // Another app, or its draft: nothing of the one before stays on show.
  opening += 1;
  runtime.value?.stop();
  runtime.value = null;
  closePane();
  shownPage.value = null;
  switching.value = false;
  await loadApp();
  if (slug.value === name) openScreen();
}, { immediate: true });
const suggestions = computed(() => suggestionsFor(definition.value, screenKey.value));
// `shown: false` leaves out the screen's drawn words and lists, read from the page: the chat's line saying what the bot
// sees, read every moment, names only the screen, its record and its forms.
const onScreen = ({ shown = true } = {}) => screenSnapshot({
  app: { name: loaded.value.app.name, slug: slug.value },
  screen: { key: shownKey.value, title: screenTitle.value },
  params: screenParams(definition.value.screens, screenKey.value, pathParts.value, route.query),
  runtime: runtime.value,
  main: shown ? mainArea.value : null,
  notice: lastSaid.value
});

// The screen on show, the list beside it and any screen still opening read nothing more: Reset and Publish clear the copy
// they read (D-71). A screen still opening is dropped, never shown, and the list closes, so the screen opens a fresh one.
function stopReading() {
  opening += 1;
  for (const made of [runtime.value, ...stillOpening]) made?.stop();
  stillOpening = [];
  closePane();
}

// Reset: the practice data starts again from the live records as they are now.
async function resetPractice() {
  resetting.value = true;
  // Reads still on their way read the copy Reset clears (D-71): they stop, and the screen reads the new copy after.
  stopReading();
  try {
    await appsApi.resetPractice(slug.value);
    notify("Practice data reset: it's a fresh copy of the live records.");
  } catch (error) {
    onError(error);
  } finally {
    openScreen();
    resetting.value = false;
  }
}

async function publish() {
  publishing.value = true;
  // The draft's reads still on their way are no longer needed, and publishing clears the copy they read (D-71).
  stopReading();
  try {
    const result = await appsApi.publish(slug.value);
    notify(`Published as version ${result.number}.`);
    goingLive = true;
    await router.replace({ path: route.path }).finally(() => {
      goingLive = false;
    });
  } catch (error) {
    onError(error);
    // Still a draft: its screen reads again.
    openScreen();
  } finally {
    publishing.value = false;
  }
}
</script>

<template>
  <div class="app-frame" :class="{ 'app-frame--chatting': chatShown && chatting && !smAndDown }" :style="{ '--app-chat-width': `${CHAT_WIDTH}px`, '--app-bar-height': `${barHeight}px`, '--app-snackbar-bottom': snackbarLift }">
    <!-- The app's own look; the details drawer and notices stay in Mercbot's. -->
    <AppTheme :theme="loaded?.theme" class="app-frame__themed">
      <header
        ref="bar"
        class="app-frame__bar"
        :class="{ 'app-frame__bar--phone': smAndDown && !isView, 'app-frame__bar--compact': isCompact, 'app-frame__bar--scrolled': scrolled, 'app-frame__bar--stage': onStage }"
        @touchstart.passive="onStage && stageSwipe.start($event)"
        @touchend="onStage && stageSwipe.end($event)"
      >
        <ShellUpButton />
        <template v-if="loaded?.app">
          <AppBarHeading :app="loaded.app" :logo="loaded.theme?.logo || ''" :title="barTitle" :mark="!isCompact" />
          <v-spacer />
          <ViewActions
            v-if="isView"
            :loaded="loaded"
            :opens="false"
            @restored="(result) => { notify(`Restored as version ${result.number}.`); reopenApp(); }"
            @retired="router.push(paths.page('/apps'))"
          />
          <template v-else>
            <!-- The app's chat (D-147), the bar's one filled button. -->
            <AppAskBot v-if="chatShown" v-model="chatting" :bot="appBot" :unread="Boolean(chatNews?.unread)" :compact="isCompact" :phone="smAndDown" />
            <!-- The screen's own actions (D-170): icon buttons, the rest and any destructive one in the overflow menu. On a
                 phone that menu also holds the platform's entries, so the bar has one. -->
            <AppBarActions v-if="barActionsPart" :key="`${runs}:${barActionsPart.path}`" :part="barActionsPart" :icons="isCompact ? COMPACT_BAR_ICONS : BAR_ICONS" :more="smAndDown ? platformMenu : []" />
            <!-- On a phone the bar keeps one line (a Material 3 top app bar): its other actions, and the Settings page
                 where no rail has it (D-168), sit in one overflow menu. -->
            <AppMoreMenu v-else-if="smAndDown" :groups="platformMenu" />
            <template v-if="!smAndDown">
              <v-btn prepend-icon="$smartToy" variant="text" @click="askBuilder()">Ask the Builder</v-btn>
              <v-btn icon="$adsClick" :variant="pointing ? 'tonal' : 'text'" :color="pointing ? 'primary' : undefined" aria-label="Point and ask" :aria-pressed="pointing" @click="point()" />
              <v-btn icon="$info" variant="text" aria-label="App details" @click="details = !details" />
            </template>
          </template>
        </template>
        <v-skeleton-loader v-else type="text" width="160" />
        <button v-if="onStage" type="button" class="app-frame__mercbot" :aria-label="stageAsking.label" @click="askMercbot">
          <MercbotAvatar :bot="mercbot" :size="32" />
        </button>
      </header>

      <div class="app-frame__layout">
        <!-- The platform's navigation (D-168): a rail beside the screens wider, a bar fixed at a phone's foot. -->
        <AppNavigation v-if="loaded?.definition" :definition="definition" :screen="shownKey" :trail="trailKeys" :location-of="screenLocation" />

        <div class="app-frame__column">
          <AppCopyUpdate :slug="slug" :loaded="loaded" :version="version" @failed="onError" />

          <!-- A new version while something was being typed (D-202, 2026-12-07): the platform's banner over the app, its
               Reload Mercbot's dark pill (docs/ui-style.md, section 6). -->
          <v-alert v-if="newVersion && loaded?.app" type="info" variant="tonal" density="compact" rounded="0" class="app-frame__updated" data-testid="app-new-version">
            <div class="d-flex align-center flex-wrap ga-3">
              <div>{{ loaded.app.name }} was updated. Finish what you're typing, then reload to use the new version.</div>
              <v-spacer />
              <MercbotPill tone="dark" @click="reloadNow">Reload</MercbotPill>
            </div>
          </v-alert>

          <AppNeedsAi v-if="loaded?.needsAi" :slug="slug" :loaded="loaded" @switched="loaded = { ...loaded, needsAi: false }; notify(`AI is on for ${loaded.app.name}.`)" @failed="onError" />

          <v-alert v-if="version === 'draft' && loaded?.version?.draft" type="info" variant="tonal" density="compact" rounded="0" class="app-frame__draft">
            <div class="d-flex align-center flex-wrap ga-3">
              <div>
                <div>Practice data: changes here are thrown away when you publish.</div>
                <div v-if="loaded.version.summary" class="text-on-surface-variant">Draft: {{ loaded.version.summary }}</div>
              </div>
              <v-spacer />
              <v-btn v-pending="resetting" variant="text" size="small" :disabled="publishing" @click="resetPractice">Reset practice data</v-btn>
              <!-- The platform's banner over the app: its main action is Mercbot's dark pill (docs/ui-style.md, section 6). -->
              <MercbotPill v-pending="publishing" tone="dark" :disabled="resetting" @click="publish">Publish</MercbotPill>
            </div>
          </v-alert>

          <!-- The live app with a draft waiting (21 Dec 2026): its card may be far up a chat, or never posted, so the app
               itself says so, one step from the draft, where it's tried and published. -->
          <v-alert v-if="version === 'live' && loaded?.definition && loaded?.app?.draftVersionId" type="info" variant="tonal" density="compact" rounded="0" class="app-frame__draft-waiting" data-testid="app-draft-waiting">
            <div class="d-flex align-center flex-wrap ga-3">
              <div>A newer draft of {{ loaded.app.name }} is waiting to be published.</div>
              <v-spacer />
              <MercbotPill tone="dark" :to="{ path: route.path, query: { ...route.query, version: 'draft' } }">Open the draft</MercbotPill>
            </div>
          </v-alert>

          <!-- The app's own area, where its CSS applies, never to the platform's bar and navigation around it: inside a
               fence that CSS can't take down (AppStyleArea). Its dialogs open over the whole page (AppDialog.vue). -->
          <AppStyleArea
            :area="loaded?.app?.id ?? ''"
            :css="loaded?.style || ''"
            grow
            class="app-frame__body"
            :data-screen="shownKey"
          >
            <v-progress-linear v-if="switching" indeterminate color="primary" height="3" absolute class="app-frame__switching" aria-label="Opening the screen" />

            <!-- List-detail (D-170): on an expanded window, the list this screen was opened from, beside it. -->
            <AppPane v-if="paneRuntime && runtime" side="list" :width="listWidth" :label="paneTitle" data-testid="app-list-pane">
              <div class="app-frame__parts d-flex flex-column ga-4">
                <AppScreenPane :key="paneRuns" :runtime="paneRuntime" :parts="paneParts" :layer="paneLayer" :shown="{ screen: shownKey, params: shownParams }" />
              </div>
            </AppPane>

            <main ref="mainArea" class="app-frame__main" :class="{ 'app-frame__main--pointing': pointing, 'app-frame__main--above-bar': navKind === 'bar', 'app-frame__main--fab': hasFab, 'app-frame__main--beside': supportingBeside }" @click.capture="onPointClick" @mousemove="onPointMove">
              <v-alert v-if="pointing" type="info" variant="tonal" density="compact" class="mb-4">Click the part of the screen you want to ask the Builder about, or press Esc to stop.</v-alert>

              <!-- Why it couldn't open, in place (docs/ui-style.md, section 9): a failed read in error with Try again, an app or
                   screen that isn't there in info. -->
              <v-alert v-if="problem" :type="retryable ? 'error' : 'info'" variant="tonal" density="compact" class="app-frame__problem" data-testid="app-frame-problem">
                {{ problem }}
                <!-- Opened live (a pin, a link) with only a draft: the draft is one step away, and it's published from there. -->
                <template v-if="version === 'live' && !loaded?.definition && loaded?.app?.draftVersionId">
                  <div class="mt-1">Its draft is ready: open it to try it, then publish it from there.</div>
                  <MercbotPill tone="dark" class="mt-3" :to="{ path: route.path, query: { version: 'draft' } }" replace>Open the draft</MercbotPill>
                </template>
                <template v-if="retryable" #append><v-btn variant="text" size="small" data-testid="app-frame-retry" @click="reopenApp">Try again</v-btn></template>
              </v-alert>
              <AppSettingsPage v-else-if="settingsShown" :items="navigation.settings" :location-of="screenLocation" />
              <!-- The same bones as the page's first paint (AppOpening.vue, index.html): one loading shape (D-224). -->
              <AppOpening v-else-if="!loaded || (screen && !runtime)" in-frame label="Opening the app…" />
              <v-alert v-else-if="!screen" type="info" variant="tonal" density="compact" class="app-frame__problem">That screen doesn't exist in this app.</v-alert>
              <div v-else :key="runs" class="app-frame__parts d-flex flex-column ga-4" :class="{ 'app-frame__parts--reading': reading }">
                <v-alert v-for="trouble in recordTrouble" :key="trouble.text" type="error" variant="tonal" density="compact" data-testid="app-record-trouble">
                  {{ trouble.text }}
                  <template v-if="trouble.retry.length" #append><v-btn v-pending="retryingRecords" variant="text" size="small" @click="retryRecords(trouble.retry)">Try again</v-btn></template>
                </v-alert>
                <AppNode v-for="part in shownParts.main" :key="part.path" :node="part.node" :path="part.path" />
                <!-- The supporting pane's content (D-170) under the screen's, where the window has no room beside it and the pane says it goes below. -->
                <div v-if="supporting.length && !supportingBeside" class="app-frame__parts d-flex flex-column ga-4" :data-app-path="shownParts.supporting.path" data-app-type="supporting" data-testid="app-supporting">
                  <AppNode v-for="part in supporting" :key="part.path" :node="part.node" :path="part.path" />
                </div>
              </div>
            </main>

            <!-- Material 3's supporting pane (D-170): the screen's secondary content beside it on an expanded window. -->
            <AppPane v-if="supportingBeside" :key="runs" side="supporting" :width="PANES.supporting" :label="supportingLabel" :data-app-path="shownParts.supporting.path" data-app-type="supporting" data-testid="app-supporting">
              <div class="app-frame__parts d-flex flex-column ga-4">
                <AppNode v-for="part in supporting" :key="part.path" :node="part.node" :path="part.path" />
              </div>
            </AppPane>
            <AppCelebration v-if="celebration" :key="celebration.key" :message="celebration.message" />
          </AppStyleArea>
        </div>
      </div>
      <!-- Over the window, outside the app's area (D-168): a screen's FAB, and Point and ask's outline. -->
      <div ref="layer" class="app-frame__layer" :style="{ '--app-fab-bottom': navKind === 'bar' ? '80px' : '0px', '--app-fab-right': chatShown && chatting && !smAndDown ? `${CHAT_WIDTH}px` : '0px' }">
        <div v-if="pointing && highlight" class="app-frame__highlight" :style="highlight" />
      </div>
      <!-- The list pane's own layer (D-170): its FAB at the pane's foot, on its right. -->
      <div ref="paneLayer" class="app-frame__layer" :style="{ '--app-fab-bottom': '0px', '--app-fab-right': `${paneFabRight}px` }" />
    </AppTheme>

    <!-- The app's chat (D-147): a resize never opens or closes it, only Ask and its own close do. Vuetify's drawer would
         open itself as it stops being temporary (a phone's width widened) and close as it becomes so. It is temporary on
         a phone alone: Vuetify's own mobile width runs to 1279px, where its scrim over the app would close the chat at a
         tap on the app or a move to another screen, so a laptop's app beside the sidebar keeps the chat beside it. -->
    <v-navigation-drawer
      v-if="chatShown"
      v-model="chatting"
      location="right"
      :temporary="smAndDown"
      :mobile="false"
      disable-resize-watcher
      :width="chatWidth"
      class="app-frame__chat"
    >
      <AppBotChat v-if="chatting" :slug="slug" :bot="appBot" :suggestions="suggestions" :snapshot="onScreen" :me="loaded?.me?.id || ''" :width="chatWidth" @close="chatting = false" />
    </v-navigation-drawer>

    <v-navigation-drawer v-if="loaded?.app" v-model="details" location="right" temporary width="440">
      <AppDetailsPanel v-if="details || detailsOpened" :loaded="loaded" :home="home" @restored="(result) => { notify(`Restored as version ${result.number}.`); reopenApp(); }" @narrowed="(result) => { notify(`Saved as version ${result.number}.`); reopenApp(); }" @failed="(message) => notify(message, 'error')" @themed="() => { notify('Saved.'); reopenApp(); }" @ask="(about) => askBuilder(null, about)" @said="notify" @updated="(message) => { notify(message); details = false; reopenApp(); }" @removed="(name) => router.push({ path: paths.page('/apps'), query: { removed: name } })" />
    </v-navigation-drawer>

    <MercbotConfirmDialog
      v-model="askingConfirm"
      :title="confirming[0]?.question || ''"
      text="It's done as you, in this app's connected account."
      confirm-label="Go ahead"
      :danger="false"
      @confirm="confirmConnected"
    />
    <MercbotConfirmDialog
      v-model="askingExit"
      :title="`Exit ${loaded?.app?.name || 'this app'}?`"
      :text="`You'll leave ${loaded?.app?.name || 'the app'} and go ${exitWords.replace(/^Back/u, 'back')}.`"
      :confirm-label="`Exit ${loaded?.app?.name || 'the app'}`"
      :danger="false"
      data-testid="app-exit-ask"
      @confirm="leave"
    />
    <!-- Above the phone's navigation bar and a FAB, never over them (D-170). -->
    <v-snackbar v-model="snackbar.open" :color="snackbar.color" :timeout="snackbarTimeout" :style="{ marginBottom: 'calc(8px + var(--app-snackbar-bottom, 0px))' }" data-testid="app-snackbar">
      {{ snackbar.text }}
      <template v-if="snackbar.action" #actions>
        <v-btn variant="text" @click="snackbar.action.run()">{{ snackbar.action.label }}</v-btn>
      </template>
    </v-snackbar>
  </div>
</template>

<style scoped>
.app-frame {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
}
.app-frame--chatting {
  padding-right: var(--app-chat-width);
}
.app-frame__chat :deep(.v-navigation-drawer__content) {
  overflow: hidden;
}
.app-frame__themed {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}
/* Material 3's small top app bar: 64px, its leading control 16px in (centred over the rail's destinations), on surface,
   and surface-container once the page scrolls under it; it stays at the top of the window. */
.app-frame__bar {
  position: sticky;
  top: 0;
  z-index: 4;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  min-height: 64px;
  padding: 8px 16px;
  background: rgb(var(--v-theme-surface));
  transition: background-color 200ms cubic-bezier(0.2, 0, 0, 1);
}
.app-frame__bar--scrolled {
  background: rgb(var(--v-theme-surface-container));
}
/* Mercbot at the end of an app's header on amazing mode's stage, as in the corner of the stage's bar. */
.app-frame__mercbot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  border-radius: 50%;
}
.app-frame__mercbot:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}
/* On the stage its close is the stage's ×: at least 44 px, as every tap target there (the stage's own bar's was). */
.app-frame__bar--stage :deep([data-testid="jskit-shell-back"]) {
  min-width: 44px;
  min-height: 44px;
}
/* A phone's bar is one line: the heading gives way (its name or title ends in "…") before anything wraps. Beside a
   rail its leading control stays 16px in, over the rail's destinations; in a compact window, 4px. */
.app-frame__bar--phone {
  flex-wrap: nowrap;
}
.app-frame__bar--compact {
  gap: 4px;
  padding: 8px 4px;
}
.app-frame__bar--phone > :deep(.app-bar-heading__name),
.app-frame__bar--phone > :deep(.app-bar-heading__title) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* Shown only once a move between screens takes long enough to notice. */
.app-frame__switching {
  top: 0;
  z-index: 1;
  opacity: 0;
  animation: app-frame-switching 0s linear 300ms forwards;
}
@keyframes app-frame-switching {
  to {
    opacity: 1;
  }
}
.app-frame__main--pointing {
  cursor: crosshair;
}
.app-frame__highlight {
  position: fixed;
  pointer-events: none;
  border: 2px solid rgb(var(--v-theme-primary));
  border-radius: 8px;
  z-index: 10;
}
.app-frame__draft,
.app-frame__updated {
  flex: 0 0 auto;
}
/* The rail beside the screens; the notices and the app's area in a column of their own, so the rail runs from the bar
   to the window's foot. */
.app-frame__layout {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
}
.app-frame__column {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}
/* The area is AppStyleArea's own element, inside its fence: this frame's scope reaches it from the column. */
.app-frame__column :deep(.app-frame__body) {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 0;
}
@media (max-width: 599px) {
  .app-frame__bar > .view-actions {
    flex-basis: 100%;
  }
}
/* A pane's margin is Material 3's: 16px in a compact window, 24px wider (D-170). A screen fills its pane; only one of
   words alone stops at a reading measure. */
.app-frame__main {
  --app-margin: 24px;
  flex: 1;
  min-width: 0;
  padding: var(--app-margin);
}
@media (max-width: 599px) {
  .app-frame__main {
    --app-margin: 16px;
  }
}
.app-frame__parts--reading,
.app-frame__problem {
  max-width: 720px;
}
/* With its supporting pane beside it (D-170), the screen is as wide as its widest list (840px, AppList) and its margins,
   so the pane sits by the content rather than across an empty band at the window's far side (D-195). */
.app-frame__main--beside {
  flex: 0 1 calc(840px + 2 * var(--app-margin));
}
/* The bottom bar on phones (80px, D-168) is fixed over the screen: the screen's end scrolls clear of it, and of a FAB
   (D-167). */
.app-frame__main--above-bar {
  padding-bottom: calc(var(--app-margin) + 80px + env(safe-area-inset-bottom));
}
.app-frame__main--fab {
  padding-bottom: calc(var(--app-margin) + 72px + env(safe-area-inset-bottom));
}
.app-frame__main--above-bar.app-frame__main--fab {
  padding-bottom: calc(var(--app-margin) + 80px + 72px + env(safe-area-inset-bottom));
}
</style>
