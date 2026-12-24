import { onBeforeUnmount, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { serverUrl } from "@/components/mercbot/serverUrl.js";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";

// What the home's layer parts share (AppCalendars.vue, D-246; AppAddressBooks.vue, D-249): their reads, their rows by
// account and their rows' presses, a provider's logo from the server, how long ago a linked thing last synced, and the
// way to connect a provider's account.

/** The most pages a part reads on of one calendar or book a visit: the platform's schedule reads the rest. */
const READ_ON_MOST = 50;

/** A provider's logo, as a tile, from the server (inside an app too). */
export const providerLogo = (plugin) => serverUrl(`/api/plugins/${plugin}/logo.svg?tile=1`);

/**
 * The providers' logos a part shows: each one's own, until it can't be loaded (an app whose logo we may not show has
 * none), then null, and the part shows its own icon rather than a broken picture. Called in the part's setup.
 */
export function useProviderLogos() {
  const missing = ref(new Set());
  return {
    src: (plugin) => (missing.value.has(plugin) ? null : providerLogo(plugin)),
    failed: (plugin) => {
      missing.value = new Set([...missing.value, plugin]);
    }
  };
}

/**
 * A row's switch, as a screen reader says it: what it does, the name the row shows and its account, so two accounts'
 * calendars or books of one name never sound alike.
 */
export const switchLabel = (linked, name, account) => `${linked ? "Unlink" : "Link"} ${name}, ${account}`;

/**
 * A part's calendars or books by account, in the order they came: `{ key, provider, account, [listKey]: [...] }` each.
 * @param {Array<{ provider: string, account: string }>} entries
 * @param {string} listKey what each group calls its entries ("calendars", "books")
 */
export function byAccount(entries, listKey) {
  const grouped = new Map();
  for (const entry of entries) {
    const key = `${entry.provider}\n${entry.account}`;
    if (!grouped.has(key)) grouped.set(key, { key, provider: entry.provider, account: entry.account, [listKey]: [] });
    grouped.get(key)[listKey].push(entry);
  }
  return [...grouped.values()];
}

/** A row's list item height by its lines (docs/ui-style.md, an app's list: 56, 72 or 88px): one, and one more for each shown. */
export const rowLines = (...shown) => ["one", "two", "three"][Math.min(2, shown.filter(Boolean).length)];

/**
 * A part's cards: each account's (`byAccount`), then each provider it can't reach, with the linked calendars or books of
 * that provider it still lists under it (the server's `problems[].<listKey>`), so they can be seen and unlinked.
 * @param {{ problems?: object[] } & Record<string, any>} answer the layer's `available`
 * @param {string} listKey "calendars" or "books"
 */
export const cardsOf = (answer, listKey) => [
  ...byAccount(answer?.[listKey] || [], listKey).map((group) => ({ ...group, problem: null })),
  ...(answer?.problems || []).map((problem) => ({ key: `problem\n${problem.provider}`, provider: problem.provider, account: "", problem, [listKey]: problem[listKey] || [] }))
];

/**
 * What a linked row says of who keeps it, for the person using the part (the server's `status.linkedBy`, `byYou` and
 * `yours`, layerLocks.js keeperStatus): `mine` whether they may unlink it and choose it for new `records`, and `words`,
 * the reason beside a read-only switch ("Linked by Pat: only they, …"), or who linked one that's theirs to change too.
 * The server refuses anyone else (403 apps_layer_not_yours); this says so before they try.
 * @param {object | null} status a row's
 * @param {Array<{ id: string, name: string }>} people the home's (the screen's runtime)
 * @param {string} records "events" or "contacts"
 */
export function keeperOf(status, people, records) {
  if (!status || !("yours" in status)) return { mine: true, words: "" };
  const name = status.linkedBy ? (people || []).find((person) => String(person.id) === String(status.linkedBy))?.name || "someone else" : "";
  if (status.yours) return { mine: true, words: name && !status.byYou ? `Linked by ${name}` : "" };
  const may = `can unlink it or choose it for new ${records}.`;
  return { mine: false, words: name ? `Linked by ${name}: only they, or an owner or admin, ${may}` : `Only an owner or admin ${may}` };
}

/**
 * The rows being pressed (a switch, Put new … here, Stop), by key: `whilePending(key, work)` runs a row's press once,
 * a second while it's on its way doing nothing, and frees the row when it ends. Called in the part's setup.
 */
export function usePendingRows() {
  const pending = ref(new Set());
  async function whilePending(key, work) {
    if (pending.value.has(key)) return;
    pending.value = new Set([...pending.value, key]);
    try {
      await work();
    } finally {
      pending.value = new Set([...pending.value].filter((entry) => entry !== key));
    }
  }
  return { pending, whilePending };
}

/**
 * "Synced just now", or how long ago: minutes within the hour, hours within the day, then days (a calendar whose provider
 * hasn't answered for days says "3 days ago", never "4320 min ago").
 */
export function syncedWords(iso) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  if (!Number.isFinite(minutes)) return "Synced";
  if (minutes < 1) return "Synced just now";
  if (minutes < 60) return `Synced ${minutes} min ago`;
  const [count, unit] = minutes < 24 * 60 ? [Math.floor(minutes / 60), "hour"] : [Math.floor(minutes / (24 * 60)), "day"];
  return `Synced ${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

/**
 * What a part says of a provider it can't reach: that the app isn't allowed to use it yet, and who allows it (no Connect,
 * which wouldn't help), or the provider's own words, with Connect unless the refusal is Mercbot's own (`mercbotSide`:
 * an action its app doesn't offer, a failure on its side), which connecting can't mend (bug 71).
 * @param {{ problem: string, notAllowed?: boolean, mercbotSide?: boolean }} problem as the layer answers it
 * @param {string} name the provider's name ("Google Calendar")
 */
export function problemWords(problem, name) {
  if (problem.notAllowed) {
    return { text: `This app isn't allowed to use ${name} yet. A home's owner or admin turns it on in the app's Logic tab, under Connected accounts its scripts may use.`, connect: false };
  }
  // Its first sentence: what's wrong. A connected app's refusal goes on with what a bot should do next, never the person's.
  const text = String(problem.problem || "").split(/(?<=[.!?])\s+/u)[0];
  return { text: `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/u.test(text) ? "" : "."}`, connect: !problem.mercbotSide };
}

/**
 * The part's Connect: opens Connect apps on the provider (`providers[name].plugin`), where its account is added, signed in
 * to or typed in (a CalDAV server, a feed's link): the home's page with `?connect=<app>`, which the shell opens it by (an
 * app's own screen is outside the shell); Back comes back to the app, where the part reads again. Called in the part's
 * setup.
 * @param {Record<string, { plugin: string }>} providers
 */
export function useProviderConnect(providers) {
  const router = useRouter();
  const home = usePaths().page("/");
  return (provider) => router.push({ path: home, query: { connect: providers[provider].plugin } });
}

/**
 * A part's reads of its layer (`ask(op, input)`, the runtime's calendars or addressBooks for the part's path): `available`
 * read with only the latest answer kept, so a read that ends after a later one changes nothing; a first read that fails
 * said as such (`failed`, with Try again), a later one leaving what's shown. And a linked calendar or book still being
 * read is read on a page at a time while the part is open, at most READ_ON_MOST pages a visit, each page's count shown on
 * its row and the list read again once it stops (done, refused, held by another sync, or at its most); its switch stays free meanwhile. Back from connecting an account in another window, the
 * part reads again, once it has read. Called in the part's setup.
 * @param {(op: string, input?: object) => Promise<any>} ask
 * @param {import("vue").Ref<boolean>} live whether the app is live (a draft links nothing)
 */
export function useLayerReads(ask, live) {
  const answer = ref(null);
  const failed = ref(false);
  const reading = ref(new Set());
  let latest = 0;
  let open = true;
  const onFocus = () => {
    if (answer.value) void read();
  };
  onMounted(() => window.addEventListener("focus", onFocus));
  onBeforeUnmount(() => {
    open = false;
    window.removeEventListener("focus", onFocus);
  });

  async function read() {
    if (!live.value) return;
    const mine = (latest += 1);
    const found = await ask("available");
    if (mine !== latest || !open) return;
    if (found) {
      answer.value = found;
      failed.value = false;
    } else if (!answer.value) {
      failed.value = true;
    }
  }

  /**
   * A read-on step's answer shown on its row: how many events or contacts are in (`total`), and whether a book is still
   * being read, without asking for the whole list again (every provider's) for each page.
   */
  function showStep(id, step) {
    const entries = answer.value?.calendars || answer.value?.books || [];
    for (const entry of entries) {
      if (String(entry.linked) !== String(id) || !entry.status || !Number.isFinite(step?.total)) continue;
      if ("eventsIn" in entry.status) entry.status = { ...entry.status, eventsIn: step.total };
      if ("contactsIn" in entry.status) entry.status = { ...entry.status, contactsIn: step.total, reading: !step.done };
    }
  }
  async function readOn(id) {
    if (!id || reading.value.has(id)) return;
    reading.value = new Set([...reading.value, id]);
    try {
      for (let page = 0; open && page < READ_ON_MOST; page += 1) {
        const step = await ask("sync", { id });
        if (!open) return;
        // Another sync holds it (`busy`, D-15: the schedule's turn, maybe on another server): it reads it on itself.
        if (!step || step.done || step.problem || step.busy) break;
        showStep(id, step);
      }
      // The list read again once the reading stops: when it was last synced, and how it stands.
      if (open) await read();
    } finally {
      reading.value = new Set([...reading.value].filter((entry) => entry !== id));
    }
  }

  // The failed first read's Try again: one read at a time, its button marked as working meanwhile (`retrying`).
  const retrying = ref(false);
  async function retry() {
    if (retrying.value) return;
    retrying.value = true;
    try {
      await read();
    } finally {
      retrying.value = false;
    }
  }

  return { answer, failed, reading, read, readOn, retrying, retry };
}
