import { computed, reactive, readonly } from "vue";
import { runsInNativeApp } from "./nativeApp.js";

// Mercbot as an app people install from the website (D-133): the service worker (src/public/sw.js), the browser's
// offer to install (Chrome and Edge give one; on an iPhone or iPad it's Share → Add to Home Screen; elsewhere the
// browser's own menu, which the install guide shows), the invitation to install at the top of the home page on a phone
// (D-157), and notifications on this device, which need the person's yes: through JSKIT's push-web (D-262), the
// browser's web push or, inside a phone app, the phone's own notifications.

// A phone, for the invitation to install (D-157): a touch screen no wider than a phone's.
const PHONE = "(pointer: coarse) and (max-width: 700px)";
// How long the browser's push service has to answer a subscription.
const SUBSCRIBE_MS = 20000;

const appleDevice = () => /iPad|iPhone|iPod/u.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const runsInstalled = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
// Inside another page's frame (a preview), where browsers never let Mercbot turn notifications on.
const framed = () => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

/** The browser, as the person knows it: Edge, Firefox, Chrome (and the browsers built on it) or Safari. */
export const browserOf = (agent) =>
  /Edg\//u.test(agent) ? "Edge" : /Firefox\//u.test(agent) ? "Firefox" : /Chrome\//u.test(agent) ? "Chrome" : "Safari";

// readable-check: allow module-state - shared resource: the page's one service worker and install offer, which the account menu, the install section and Settings read
const state = reactive({
  installed: false,
  apple: false,
  framed: false,
  browser: "",
  // A phone (PHONE), as the screen is now: it follows a turn or a resize.
  phone: false,
  // Inside a phone app (Capacitor): its notifications are the phone's own, allowed again in the phone's Settings.
  native: false,
  // The browser's install offer, kept from the moment it comes: it comes once, often before the shell is up.
  offer: null,
  // The guide that is open: "apple" (Share → Add to Home Screen), "browser" (the browser's own menu), "blocked" (allowing
  // notifications again in the browser's site settings), or none.
  guide: ""
});
// readable-check: allow module-state - shared resource: the page's one service worker registration, null without one
let worker = Promise.resolve(null);
// readable-check: allow module-state - shared resource: push-web's client (`client.push`), the page's one, which the main provider hands over
let pushClient = null;

/**
 * Hands over push-web's client, as the page starts (MainClientProvider): how this device registers for notifications.
 * @param {import("@jskit-ai/push-web/client").PushClient | null | undefined} push
 */
export function configurePushClient(push) {
  pushClient = push || null;
}

/** Starts the service worker and listens for the install offer: once, as the page starts. */
export function startAppInstall() {
  // Inside a phone app Mercbot is installed already, and the app's own notifications are the device's: no invitation to
  // install, and no web service worker or web push, which would add a second device that never shows anything.
  if (runsInNativeApp()) {
    state.installed = true;
    state.native = true;
    state.apple = appleDevice();
    return;
  }
  state.installed = runsInstalled();
  state.apple = appleDevice();
  state.framed = framed();
  state.browser = browserOf(navigator.userAgent);
  const phone = window.matchMedia(PHONE);
  state.phone = phone.matches;
  // readable-check: allow released-listeners - shared resource: the screen's size, for the page's whole life
  phone.addEventListener("change", (event) => {
    state.phone = event.matches;
  });
  // readable-check: allow released-listeners - shared resource: the browser's install offer, for the page's whole life
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.offer = event;
  });
  // readable-check: allow released-listeners - shared resource: the page learns it was installed, for its whole life
  window.addEventListener("appinstalled", () => {
    state.installed = true;
    state.offer = null;
  });
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  // readable-check: allow no-service-worker - platform object: the browser's worker for Mercbot's own web push, shared files and offline page, a plain file the server serves; it registers on the web only
  worker = navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((error) => {
    console.warn("Mercbot couldn't start its service worker; it works on without being installable.", error);
    return null;
  });
}

/** The name a person recognises this device by in their list: "Chrome on Mac", "Mercbot app on Android". */
export function deviceLabel() {
  const agent = navigator.userAgent;
  const system = /Android/u.test(agent) ? "Android" : appleDevice() && navigator.maxTouchPoints > 1 ? "iPhone or iPad"
    : /Mac/u.test(agent) ? "Mac" : /Windows/u.test(agent) ? "Windows" : /Linux/u.test(agent) ? "Linux" : "this device";
  return `${runsInstalled() || runsInNativeApp() ? "Mercbot app" : browserOf(agent)} on ${system}`;
}

/** A browser whose push service isn't one the server sends to, in Mercbot's words (push-core's refusal). */
const NOT_A_PUSH_SERVICE = "This browser's notification service isn't one Mercbot can send to. Turn notifications on in Chrome, Edge, Firefox or Safari.";

/** What turning notifications on tells the person: why it didn't happen, or nothing (allowed, or they said no). */
export function notificationsOutcome(outcome) {
  return outcome === "unavailable" ? "This browser's notification service didn't answer. Try again in a moment, or in another browser." : "";
}

/** The app's install offer and this device's notifications, for the account menu, the install section and Settings. */
export function useAppInstall() {
  // Installable here: not installed yet, and the browser offers it (Chrome, Edge) or the person adds it (iPhone, iPad).
  const canInstall = computed(() => !state.installed && (Boolean(state.offer) || state.apple));
  // The invitation to install at the top of the home page (D-157): on every phone, every visit, unless Mercbot runs
  // as the installed app here. Signed in or not, put away before or not: nothing else counts.
  const invitesInstall = computed(() => state.phone && !state.installed);
  // Notifications on this device need the worker and PushManager: on an iPhone or iPad, only once it's installed. Inside
  // a phone app, the phone's own notifications, once the app has their plugin.
  const pushSupported = computed(() => (runsInNativeApp() ? Boolean(pushClient?.available)
    : "serviceWorker" in navigator && "PushManager" in window && "Notification" in window));
  const needsInstallForPush = computed(() => state.apple && !state.installed && !pushSupported.value);

  /**
   * Installs the app: the browser's own sheet where it has one (Chrome, Edge), else the guide for this device: Share →
   * Add to Home Screen on an iPhone or iPad, the browser's own menu anywhere else (Firefox, a private tab, a browser
   * that hasn't offered it). Answers whether it was installed.
   */
  async function install() {
    if (!state.offer) {
      openGuide();
      return false;
    }
    // An offer is good for one sheet: a later Install, after this one is closed, shows the guide, as one the browser
    // won't show does.
    const offer = state.offer;
    state.offer = null;
    try {
      await offer.prompt();
    } catch {
      openGuide();
      return false;
    }
    const { outcome } = await offer.userChoice;
    return outcome === "accepted";
  }

  /** Shows the install guide for this device. */
  function openGuide() {
    state.guide = state.apple ? "apple" : "browser";
  }

  /**
   * This device's permission for notifications, in the browser's words: "granted", "denied", "default" (not asked yet),
   * or "unsupported". Inside a phone app it is the phone's own answer (push-web's), which the page's browser
   * Notification, where a web view has one, knows nothing of; on the web, the browser's.
   * @returns {Promise<"granted" | "denied" | "default" | "unsupported">}
   */
  async function permission() {
    if (!runsInNativeApp()) return globalThis.Notification ? globalThis.Notification.permission : "unsupported";
    if (!pushClient?.available) return "unsupported";
    const answer = await pushClient.permission().catch(() => "prompt");
    return answer === "granted" || answer === "denied" ? answer : "default";
  }

  /** This device's push subscription, or null: not allowed yet, or no worker. */
  async function currentSubscription() {
    const registration = await worker;
    return registration?.pushManager ? registration.pushManager.getSubscription() : null;
  }

  /**
   * Allows notifications on this device: asks the person (the browser's or the phone's own question), registers it with
   * the server through push-web under the name the person knows it by, and keeps it. Answers "allowed", "refused" (now
   * or before) or "unavailable" (no notifications here, or the browser's push service not answering in time).
   */
  async function allowNotifications() {
    if (!pushClient?.available) return "unavailable";
    // The browser's push service may not answer (a browser without one never does): past a while, it's unavailable.
    const enabling = pushClient.enable({ label: deviceLabel() }).then(() => "allowed", (error) => {
      if (error?.messageCode === "push.device.permissionDenied") return "refused";
      if (error?.code === "push.device.endpointRefused") throw Object.assign(new Error(NOT_A_PUSH_SERVICE), { status: 400, code: error.code });
      throw error;
    });
    // The wait goes as soon as the device answers, so no timer outlives the question.
    let timer = null;
    const waited = new Promise((resolve) => { timer = setTimeout(() => resolve("unavailable"), SUBSCRIBE_MS); });
    return Promise.race([enabling, waited]).finally(() => clearTimeout(timer));
  }

  /**
   * Stops notifications on this device: the server forgets it and the browser (or phone) its subscription. `deviceId`
   * is the device the person turned off in their list, removed by its id when this device's own registration is gone.
   */
  async function stopNotifications(deviceId) {
    if (pushClient && (await pushClient.current())) {
      await pushClient.disable();
      return;
    }
    const subscription = await currentSubscription();
    if (subscription) await subscription.unsubscribe();
    if (deviceId) {
      const { accountApi } = await import("./accountApi.js");
      await accountApi.removePushDevice(deviceId);
    }
  }

  /** Which of the person's listed devices (GET /api/push) is this one, by its id, or "" when none is. */
  async function thisDeviceIn(devices) {
    if (!pushClient) return "";
    for (const device of devices) {
      if (await pushClient.isCurrent(device)) return device.id;
    }
    return "";
  }

  /** Shows a notification on this device at once, as a pushed one shows: the test Settings offers. */
  async function testNotification() {
    const registration = await worker;
    if (!registration || Notification.permission !== "granted") return false;
    await registration.showNotification("Mercbot", {
      body: "Notifications work on this device.",
      tag: "mercbot-test",
      icon: "/app-icons/icon-192.png",
      badge: "/app-icons/badge-96.png",
      data: { url: location.pathname + location.search }
    });
    return true;
  }

  return {
    state: readonly(state),
    canInstall,
    invitesInstall,
    pushSupported,
    needsInstallForPush,
    install,
    openGuide,
    // How to allow notifications again once the browser was told no: a page can't ask again, only its site settings can.
    openUnblockGuide: () => {
      state.guide = "blocked";
    },
    closeGuide: () => {
      state.guide = "";
    },
    currentSubscription,
    permission,
    allowNotifications,
    stopNotifications,
    thisDeviceIn,
    testNotification
  };
}
