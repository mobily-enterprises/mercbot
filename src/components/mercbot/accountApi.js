import { ref } from "vue";
import { isGenericHttpErrorMessage } from "@jskit-ai/http-runtime/client";
import { httpClient as client } from "./httpClient.js";
import { homePath } from "./homeApi.js";
import { runsInNativeApp } from "./nativeApp.js";
import { serverAddress } from "./serverAddress.js";
import { config } from "../../../config/public.js";

// Client for the account menu's services (packages/account).

/** The home's vault as Mercbot names it: "<home>'s vault", or "the home's vault" while the home's name isn't known. */
export const vaultName = (homeName) => (homeName ? `${homeName}'s vault` : "the home's vault");

// readable-check: allow module-state - shared resource: the work this page has seen refused, which a copy's shell parts may follow
export const workRefusals = ref(0);

/**
 * Whether a request failed because this copy refused the work (402): Mercbot itself never does, a copy built on it may,
 * and its message says why. Each one is counted, so a shell part that shows why (extensions.js) reads again.
 * @param {unknown} error
 */
export function refusedWork(error) {
  if (error?.status !== 402) return false;
  workRefusals.value += 1;
  return true;
}

// A fallback's closing sentence when it only says to try again ("Try again.", "Please try again.", "Try again in a
// moment.", "Check your connection and try again."), which the sentence saidByServer adds after it gives in its place.
// A sentence that says where, how or what ("Open Archived chats again to try again.", "Try teaching it again.") stays.
const TRIES_AGAIN = /(?:^|(?<=[.!?])\s+)(?:(?:please )?try again(?: in a moment)?|check\b[^.!?]*\b(?:and|then) try again)\.$/iu;

/**
 * What a failed request tells the person (D-312). The server's own words when it refused with some (a limit, a missing
 * permission, an outside service that didn't answer), with its reference when it gave one ("… If it keeps happening,
 * mention Ref A7K2."). When the server answered without words a person can act on (a hidden failure, a bare status,
 * a 5xx without Mercbot's own code), `fallback` says what didn't happen and the rest says it was Mercbot's fault: "…
 * Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref A7K2.", without the Ref
 * when the answer has none. When no answer came (a lost connection, a request past its deadline): "… Couldn't reach
 * Mercbot. Check your connection and try again.". Either sentence takes the place of the fallback's own last advice to
 * try again, so it isn't said twice, and words already put through the rule for the same failure are kept as they are
 * (a part that reports words it made with it). An error no server answered (a fault in the page) keeps the fallback alone, and so
 * does an empty fallback, which asks for the server's own words or nothing.
 * @param {unknown} error
 * @param {string} fallback
 */
export function saidByServer(error, fallback) {
  const message = String(error?.message || "").trim();
  const status = Number(error?.status);
  // The failure's reference: in `details`, or, from a JSON:API answer, in the params JSKIT's client keeps.
  const ref = [error?.details?.ref, error?.params?.ref].find((given) => /^[A-Z0-9]{1,12}$/u.test(given)) || "";
  // A failure on the server's side (5xx) is a refusal the person can act on only when Mercbot named it with a code of
  // its own ("No computer can start right now. Try again in a minute."); a proxy's or a crashed service's words aren't.
  const named = status < 500 || Boolean(error?.code);
  const answered = status >= 400 && named && !isGenericHttpErrorMessage(error) && message !== "Internal server error.";
  if (answered && message) return ref ? `${message} If it keeps happening, mention Ref ${ref}.` : message;
  if (!fallback) return fallback;
  const given = String(fallback).trim();
  const what = given.replace(TRIES_AGAIN, "");
  const said = (sentence) => {
    // Words already put through this rule for this failure are said as they are, never with its sentence twice.
    if (given.endsWith(sentence)) return given;
    if (!what) return sentence;
    return `${/[.!?]$/u.test(what) ? what : `${what}.`} ${sentence}`;
  };
  if (status === 0 || error?.name === "TimeoutError") return said("Couldn't reach Mercbot. Check your connection and try again.");
  if (status >= 400) {
    return said(ref ? `Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref ${ref}.` : "Something went wrong on Mercbot's side. Try again.");
  }
  return fallback;
}

// Money as the provider reports it, e.g. "$21.09" (D-16).
export function money(amount, currency = "USD") {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: amount < 1 && amount > 0 ? 4 : 2 }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

/** Spending, which the server keeps in nanodollars (a billionth of a dollar), as money. */
export function nanoMoney(nano) {
  return money((Number(nano) || 0) / 1e9);
}

/**
 * What was spent, with the uses whose cost is unknown counted apart, never as $0 (D-272): "$1.20", "$1.20 + unknown"
 * or "Unknown" when every use's cost is.
 * @param {number} nano
 * @param {number} [unknownCalls]
 */
export function spentWords(nano, unknownCalls = 0) {
  if (!(Number(unknownCalls) > 0)) return nanoMoney(nano);
  return Number(nano) > 0 ? `${nanoMoney(nano)} + unknown` : "Unknown";
}

/** A report's range as its query: its first and last day, "YYYY-MM-DD", UTC's (D-73). */
const ranged = (path, range) => `${homePath(path)}?${new URLSearchParams({ from: range.from, to: range.to })}`;

/** The kinds of news a notification is for, each one a switch in Your account → Notifications (config.push.kinds). */
const PUSH_KINDS = Object.freeze(config.push.kinds.map(({ id }) => id));

/** A person's notification settings as push-core keeps them (the kinds turned off), as Mercbot's screens read them. */
function asPushSettings(own = {}) {
  const off = new Set(own.kindsOff || []);
  return {
    ...Object.fromEntries(PUSH_KINDS.map((kind) => [kind, !off.has(kind)])),
    showText: own.showText !== false,
    quietFrom: own.quietFrom ?? null,
    quietTo: own.quietTo ?? null,
    timeZone: own.timeZone ?? null
  };
}

/**
 * What push-core answers for the signed-in person (GET /api/push, D-262), as Mercbot's screens read it: whether this
 * server sends to a device like this one (a browser's web push, a phone app's APNs or FCM), the key a browser
 * subscribes with, their settings, and their devices, each with the hash that tells this device (appInstall.js).
 */
function asPush(overview) {
  const configured = overview.configured || {};
  return {
    enabled: Boolean(runsInNativeApp() ? configured.apns || configured.fcm : configured.webpush),
    publicKey: overview.publicKey || null,
    settings: asPushSettings(overview.settings),
    devices: (overview.devices || []).map((device) => ({
      id: String(device.id),
      kind: device.kind,
      tokenHash: device.tokenHash || "",
      label: device.label || "A device",
      createdAt: device.createdAt
    }))
  };
}

// The Vault cards shown together read their items together (D-263, Data pass): the ids asked for in the same moment
// (before the page's next microtask) go in one GET /vault?ids= for each 50, the most the route answers at a time. The
// route leaves out an id that isn't one of the home's items any more, so that card's item is null (gone); a failed
// read fails each card in it, which asks again alone on Try again. accountApi holds the page's one reader.
const VAULT_IDS_AT_ONCE = 50;
const ITEM_NUMBER = /^[1-9]\d{0,17}$/u;

function vaultItemReader() {
  // Each home's Vault path, then each id asked, then the cards waiting for it.
  const asked = new Map();

  function readAsked() {
    const homes = [...asked];
    asked.clear();
    for (const [vault, waiting] of homes) {
      const ids = [...waiting.keys()];
      for (let at = 0; at < ids.length; at += VAULT_IDS_AT_ONCE) {
        const some = ids.slice(at, at + VAULT_IDS_AT_ONCE);
        client.request(`${vault}?ids=${some.join(",")}`).then((answer) => {
          const found = new Map((answer?.items || []).map((item) => [String(item.id), item]));
          for (const id of some) for (const card of waiting.get(id)) card.resolve(found.get(id) || null);
        }, (error) => {
          for (const id of some) for (const card of waiting.get(id)) card.reject(error);
        });
      }
    }
  }

  return (itemId) => {
    const id = String(itemId);
    if (!ITEM_NUMBER.test(id)) return Promise.resolve(null);
    const vault = homePath("/vault");
    if (!asked.size) queueMicrotask(readAsked);
    if (!asked.has(vault)) asked.set(vault, new Map());
    const waiting = asked.get(vault);
    if (!waiting.has(id)) waiting.set(id, []);
    return new Promise((resolve, reject) => waiting.get(id).push({ resolve, reject }));
  };
}

const readPush = async () => asPush(await client.request("/api/push"));

export const accountApi = {
  usage: () => client.request(homePath("/usage")),
  // Notifications on the person's devices (D-133), through JSKIT's push-core (D-262): their settings and devices.
  push: readPush,
  /** Saves all of a person's settings (push-core keeps them whole): answers them as saved. */
  savePushSettings: async (settings) => asPushSettings(await client.request("/api/push/settings", {
    method: "PUT",
    body: {
      kindsOff: PUSH_KINDS.filter((kind) => settings[kind] === false),
      showText: settings.showText !== false,
      quietFrom: settings.quietFrom || null,
      quietTo: settings.quietTo || null,
      timeZone: settings.timeZone || null
    }
  })),
  /** Removes one of the person's devices: answers what they have now. */
  removePushDevice: async (deviceId) => {
    await client.request(`/api/push/devices/${encodeURIComponent(deviceId)}`, { method: "DELETE" });
    return readPush();
  },
  // A browser's own device, by its push address, from any page (signing out).
  forgetPushDevice: (endpoint) => client.request("/api/push/devices/forget", { method: "POST", body: { kind: "webpush", token: endpoint } }),
  spending: (range) => client.request(ranged("/spending", range)),
  /**
   * The address of a report's CSV, which the browser downloads itself (serverAddress: the path on the web, inside a phone
   * app its signed link, "" until that comes, as a link there sends no credentials).
   */
  spendingExportUrl: (range) => serverAddress(ranged("/spending/export", range)),
  settings: () => client.request("/api/settings"),
  // The person's own name (JSKIT's settings.profile.update), which their bots call them by: at most 120 characters.
  saveName: (displayName) => client.request("/api/settings/profile", {
    method: "PATCH",
    headers: { "content-type": "application/vnd.api+json", accept: "application/vnd.api+json" },
    body: { data: { type: "user-profiles", attributes: { displayName } } }
  }),
  // The account's time zone (JSKIT's settings.preferences.update, which takes it alone), set from the browser's while
  // it's still JSKIT's default (browserTimeZone.js).
  setTimeZone: (timeZone) => client.request("/api/settings/preferences", {
    method: "PATCH",
    headers: { "content-type": "application/vnd.api+json", accept: "application/vnd.api+json" },
    body: { data: { type: "user-preferences", attributes: { timeZone } } }
  }),
  // The person's own country (packages/account countryRoutes.js): { country }, null until they say, and setting or
  // changing it, refused in words for a code that isn't one of the world's countries (countries.js).
  country: () => client.request("/api/account/country"),
  setCountry: (country) => client.request("/api/account/country", { method: "PUT", body: { country } }),
  // The account's preferred currency (JSKIT's settings.preferences.update, given it alone, as setTimeZone): a code such
  // as "EUR", which the country step pre-chooses from the person's country (countryStep.js).
  setCurrency: (currencyCode) => client.request("/api/settings/preferences", {
    method: "PATCH",
    headers: { "content-type": "application/vnd.api+json", accept: "application/vnd.api+json" },
    body: { data: { type: "user-preferences", attributes: { currencyCode } } }
  }),
  // The home's vault (D-110): its routes are the home's.
  // A page of it (accountService.js vault): { kind, q, after } as the Vault's list asks (vaultList.js); { items, next, counts }.
  vault: (params = {}) => {
    const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value));
    return client.request(homePath(`/vault${query.size ? `?${query}` : ""}`));
  },
  addVaultItem: (item) => client.request(homePath("/vault"), { method: "POST", body: item }),
  // Items from a CSV file, all of one kind, each with its row in the file: [{ row, data }].
  importVaultItems: (kind, items) => client.request(homePath("/vault/import"), { method: "POST", body: { kind, items } }),
  // Contact details read from a photo: { fields }, counted as the home's use (D-73).
  readVaultPhoto: (photo) => {
    const form = new FormData();
    form.append("photo", photo, "photo.jpg");
    return client.request(homePath("/vault/read-photo"), { method: "POST", body: form });
  },
  // One item as a chat's Vault card shows it, or null once it's gone (read with the other cards', vaultItemReader), an item
  // changed in place by the home's owners and admins, and an item's hidden values for anyone in the home (Show), D-263.
  vaultItem: vaultItemReader(),
  updateVaultItem: (itemId, data) => client.request(homePath(`/vault/${encodeURIComponent(itemId)}`), { method: "PATCH", body: { data } }),
  revealVaultItem: (itemId) => client.request(homePath(`/vault/${encodeURIComponent(itemId)}/reveal`), { method: "POST", body: {} }),
  deleteVaultItem: (itemId) => client.request(homePath(`/vault/${encodeURIComponent(itemId)}`), { method: "DELETE" }),
  resetComputers: () => client.request(homePath("/computers/reset"), { method: "POST", body: {} })
};

/* global __MERCBOT_VERSION__, __MERCBOT_BUILT_AT__ */
// What the About dialog shows and copies.
export function versionInfo() {
  const platform = navigator.userAgentData?.platform || navigator.platform || "Unknown";
  return {
    version: typeof __MERCBOT_VERSION__ === "string" ? __MERCBOT_VERSION__ : "dev",
    builtAt: typeof __MERCBOT_BUILT_AT__ === "string" ? __MERCBOT_BUILT_AT__ : "",
    channel: import.meta.env.PROD ? "stable" : "development",
    platform
  };
}
