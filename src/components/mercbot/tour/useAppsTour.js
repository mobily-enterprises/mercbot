import { computed, onScopeDispose, ref, watch } from "vue";
import { OFFER, SUGGESTION, TOUR_STEPS, cardFor, laterStep, tourKey } from "./appsTourSteps.js";

/** How often the tour looks at the real state it waits for (the bar, an app's frame, the chat). */
export const TICK_MS = 250;
/** How long Ask Planner may take to show in Calendar's frame before the tour says Calendar didn't open. */
export const ASK_WAIT_MS = 20_000;
/** How long after the person's message the tour says nothing is in Calendar yet. */
export const LATE_MS = 90_000;
/** How often Calendar's events are read while the tour waits for the event, besides after each bot message. */
export const READ_EVERY_MS = 5_000;

/**
 * The apps tour (D-278): where the person is in it (`step`, `stage`, the card), and its waits, each for the real thing:
 * Calendar open in the home's bar, Ask Planner's chat open in its frame, the person's own message sent, the event in
 * Calendar (its late timer stopped while the bot asks the person something), the bar gone with the last app. Skipping
 * or finishing tells the server it was seen (`seen`), once; a replay (`mode` "replay") never does. Its only AI call is
 * the person's own message, which it puts in the chat's box.
 * @param {{
 *   openApps: ReturnType<typeof import("../../apps/useOpenApps.js").useOpenApps>,
 *   readCalendar: () => Promise<{ app: { slug: string, name: string }, botName: string } | null>,
 *   readEvents: () => Promise<number>,
 *   probe: { askOpen: (slug: string) => boolean | null },
 *   chat: () => ({ messages: object[], me: string, botName: string } | null),
 *   phone: () => boolean,
 *   blocked: () => boolean,
 *   suggest: (text: string) => void,
 *   focusMessage: () => void,
 *   drawer: (open: boolean) => void,
 *   leave: (where: "center") => void,
 *   seen: () => Promise<unknown>
 * }} options `readCalendar` the home's Calendar and its bot's name (null without one), `readEvents` how many of
 *   Calendar's events are named as the suggested message's (the server's count, never one page of them), `probe.askOpen` whether Ask Planner's chat is open in the app's
 *   frame (null while the button isn't there), `blocked` whether another dialog holds the page (tourModals.js), during
 *   which the tour shows no card, moves no step and takes no focus or key, resuming at the same card once it closes, `chat` the open chat with its one bot's name ("" for several; null with
 *   no bot), `focusMessage` moves the focus to the chat's message box, its text kept and the caret at its end, `drawer`
 *   opens or closes a phone's sidebar
 */
export function useAppsTour({ openApps, readCalendar, readEvents, probe, chat, phone, blocked, suggest, focusMessage, drawer, leave, seen }) {
  const running = ref(false);
  const offering = ref(false);
  const mode = ref("");
  const index = ref(0);
  const stage = ref("show");
  const calendar = ref(null);
  const chatBot = ref("");
  // Bumped at each new card, for the card to take the focus.
  const focusTick = ref(0);

  let timer = null;
  let stageAt = 0;
  let drawerOpen = false;
  let lookedAgain = false;
  let looks = 0;
  // The chat step's: the messages there as it started, how many of Calendar's events were named so then, and its reads.
  let known = new Set();
  let before = Promise.resolve(0);
  let botsRead = 0;
  let readAt = 0;
  let reading = false;
  // While the bot's question is open: the stage it interrupted, and how long that stage had run.
  let resumeAs = "working";
  let workedFor = 0;

  // Another dialog holds the page: the tour waits under it (D-278, amended 2026-12-07).
  const paused = computed(() => running.value && Boolean(blocked()));
  const step = computed(() => (running.value && !offering.value ? TOUR_STEPS[index.value] || null : null));
  const slug = () => calendar.value?.app.slug || "";
  // Started, while it reads the home's apps: no card yet, never the one the tour before left.
  const opening = ref(false);
  const card = computed(() => {
    if (!running.value || opening.value) return null;
    if (offering.value) return OFFER;
    return cardFor({
      step: step.value.id,
      stage: stage.value,
      phone: phone(),
      appName: calendar.value?.app.name || "Calendar",
      botName: calendar.value?.botName || "",
      chatBot: chatBot.value,
      slug: slug()
    });
  });
  const counter = computed(() => (step.value ? `Step ${index.value + 1} of ${TOUR_STEPS.length}` : ""));
  const announcement = computed(() => (card.value ? [counter.value, card.value.title, card.value.body].filter(Boolean).join(". ") : ""));

  /** A phone's sidebar open for the cards that point into it, and closed after. */
  function followDrawer() {
    if (blocked()) return;
    const wanted = phone() && Boolean(card.value?.inSidebar);
    if (wanted === drawerOpen) return;
    drawerOpen = wanted;
    drawer(wanted);
  }

  function show(next) {
    looks = 0;
    stage.value = next;
    stageAt = Date.now();
    if (!blocked()) focusTick.value += 1;
    followDrawer();
  }

  // Calendar on show, on its own screen or beside the chats.
  const calendarShown = () => [openApps.state.active, openApps.state.beside].includes(slug());
  function showCalendar() {
    if (calendarShown()) return;
    if (openApps.state.apps.some((app) => app.slug === slug())) openApps.show(slug());
    else openApps.open(calendar.value.app);
  }
  const mine = (message, me) => message.role === "user" && String(message.authorUserId ?? "") === String(me) && !message.pending && !message.failed;
  const botsSince = (messages) => messages.filter((message) => message.role === "bot" && !known.has(String(message.id))).length;
  // The bot asking the person something: its newest message, new since the step started, a question card for them (or
  // for no one named) not yet answered nor closed.
  const asking = (messages, me) => {
    const newest = messages.findLast((message) => message.role === "bot");
    const forThem = !newest?.body?.for || String(newest.body.for.id) === String(me);
    return Boolean(newest && !known.has(String(newest.id)) && newest.kind === "choice" && forThem && !newest.body?.chosen && !newest.body?.inactive);
  };

  function enter(at) {
    if (at >= TOUR_STEPS.length) {
      finish();
      return;
    }
    const id = TOUR_STEPS[at].id;
    // The home's sample Calendar may come with its first read of its apps (D-277), after the tour read them: read again
    // once, the card before staying until the answer.
    if (id === "open" && !calendar.value && !lookedAgain) {
      lookAgain(at);
      return;
    }
    index.value = at;
    if (TOUR_STEPS[at].needsCalendar && !calendar.value) {
      if (id === "open") show("missing");
      else enter(laterStep(at, { calendar: false }));
      return;
    }
    if (id === "open") show(calendarShown() ? "done" : "wait");
    else if (id === "ask") {
      showCalendar();
      show("wait");
    } else if (id === "chat") enterChat();
    else if (id === "close") show(openApps.state.apps.length ? "wait" : "none");
    else show("show");
  }

  // While it says there's none, the home's apps are read again every 5 s: an open that adds the sample Calendar may
  // still be adding it.
  async function lookStill() {
    looks += 1;
    const found = await readCalendar().catch(() => null);
    if (!found || !running.value || `${step.value?.id}/${stage.value}` !== "open/missing") return;
    calendar.value = found;
    show("wait");
  }

  async function lookAgain(at) {
    lookedAgain = true;
    const before = index.value;
    const found = await readCalendar().catch(() => null);
    if (!running.value || index.value !== before) return;
    calendar.value = found;
    enter(at);
  }

  function enterChat() {
    const open = chat();
    if (!open) {
      chatBot.value = "";
      show("nochat");
      return;
    }
    chatBot.value = open.botName;
    known = new Set(open.messages.map((message) => String(message.id)));
    // Not read: counted as none, so any event named so that the read after the message finds counts as the new one.
    before = readEvents().catch(() => 0);
    openApps.hide();
    suggest(SUGGESTION);
    show("wait");
  }

  async function readNow(messages) {
    if (reading) return;
    reading = true;
    readAt = Date.now();
    botsRead = botsSince(messages);
    const at = index.value;
    const [earlier, now] = await Promise.all([before, readEvents().catch(() => null)]);
    reading = false;
    if (!running.value || index.value !== at || !["working", "late"].includes(stage.value)) return;
    if (now !== null && now > earlier) {
      showCalendar();
      show("done");
    }
  }

  function tick() {
    if (blocked()) return;
    const id = step.value?.id;
    const at = `${id}/${stage.value}`;
    const since = Date.now() - stageAt;
    if (at === "open/wait" && calendarShown()) show("done");
    else if (at === "open/missing" && since >= READ_EVERY_MS * (looks + 1)) lookStill();
    else if (at === "ask/wait" || at === "ask/failed") {
      const open = probe.askOpen(slug());
      if (open === true) show("done");
      else if (at === "ask/wait" && open === null && since >= ASK_WAIT_MS) show("failed");
    } else if (id === "chat" && ["wait", "working", "question", "late"].includes(stage.value)) tickChat(since);
    else if (at === "close/wait" && !openApps.state.apps.length) show("done");
  }

  function tickChat(since) {
    const open = chat();
    if (!open) return;
    if (stage.value === "wait") {
      if (!open.messages.some((message) => !known.has(String(message.id)) && mine(message, open.me))) return;
      show("working");
      botsRead = botsSince(open.messages);
      readAt = Date.now();
      return;
    }
    // A question the bot asks first: the card points at it and waits, the late timer stopped, until it's answered.
    if (stage.value === "question") {
      if (asking(open.messages, open.me)) return;
      show(resumeAs);
      stageAt -= workedFor;
      return;
    }
    if (asking(open.messages, open.me)) {
      resumeAs = stage.value;
      workedFor = since;
      show("question");
      return;
    }
    if (stage.value === "working" && since >= LATE_MS) show("late");
    if (botsSince(open.messages) > botsRead || Date.now() - readAt >= READ_EVERY_MS) readNow(open.messages);
  }

  function stopTicking() {
    clearInterval(timer);
    timer = null;
  }

  function finish() {
    const told = mode.value !== "replay";
    running.value = false;
    offering.value = false;
    stopTicking();
    if (drawerOpen) {
      drawerOpen = false;
      drawer(false);
    }
    if (told) seen().catch(() => {});
  }

  /**
   * The tour started: "welcome" (the whole walk), "whats_new" (asked about first) or "replay" (from Help, never told to
   * the server). One already running carries on.
   * @param {"welcome" | "whats_new" | "replay"} startMode
   */
  async function start(startMode) {
    if (running.value) return;
    mode.value = startMode;
    running.value = true;
    opening.value = true;
    calendar.value = await readCalendar().catch(() => null);
    opening.value = false;
    if (!running.value) return;
    offering.value = startMode === "whats_new";
    drawerOpen = false;
    lookedAgain = false;
    if (offering.value && !blocked()) focusTick.value += 1;
    else if (!offering.value) enter(0);
    // readable-check: allow released-timers - shared resource: the tour's one look at the state it waits for, released as it ends and with its scope
    timer = setInterval(tick, TICK_MS);
  }

  /**
   * A card's button: "next", "skipStep", "skipTour", "done", "take", "notNow", "openCalendar", "openCenter", "toMessage", or
   * "primary" for the card's main one.
   * @param {string} action
   */
  function act(action) {
    if (!running.value) return;
    if (action === "primary") {
      const main = card.value?.buttons.find((button) => button.kind === "main");
      if (main) act(main.action);
    } else if (action === "next") enter(index.value + 1);
    else if (action === "skipStep") enter(laterStep(index.value, { calendar: Boolean(calendar.value) }));
    else if (action === "take") {
      offering.value = false;
      enter(0);
    } else if (action === "openCalendar") openApps.open(calendar.value.app);
    else if (action === "toMessage") focusMessage();
    else if (action === "openCenter") {
      finish();
      leave("center");
    } else finish();
  }

  /**
   * A key pressed on the page while the tour runs: Escape skips it, Enter on the card takes its main button.
   * @param {KeyboardEvent} event
   * @param {unknown} cardElement
   */
  function key(event, cardElement) {
    const what = running.value && !blocked() ? tourKey(event, cardElement) : null;
    if (!what) return;
    event.preventDefault();
    act(what === "primary" ? "primary" : "skipTour");
  }

  // Paused, its waits' clocks stop too; resumed, its card takes the focus back and a phone's sidebar follows it again.
  let pausedAt = 0;
  watch(paused, (now) => {
    if (now) {
      pausedAt = Date.now();
      return;
    }
    if (!running.value) return;
    const pausedFor = Date.now() - pausedAt;
    stageAt += pausedFor;
    readAt += pausedFor;
    focusTick.value += 1;
    followDrawer();
  }, { flush: "sync" });

  onScopeDispose(stopTicking);

  return { running, offering, paused, mode, step, stage, card, counter, announcement, focusTick, start, act, key };
}
