import { isStagingOrProduction } from "@jskit-ai/kernel/shared/support/appEnvironment";

// A plain screen, 64 by 40: what every stand-in computer shows.
const SCREEN = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAoAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCr/wAIrrn/AD4/+RU/xo/4RXXP+fH/AMip/jXplFXzE2PM/wDhFdc/58f/ACKn+NH/AAiuuf8APj/5FT/GvTKKOYLHmf8Awiuuf8+P/kVP8aP+EV1z/nx/8ip/jXplFHMFjzP/AIRXXP8Anx/8ip/jR/wiuuf8+P8A5FT/ABr0yijmCwUUUUhhRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQB//Z", "base64");

/**
 * Outside staging and production only (APP_ENV, D-87), with MERCBOT_TEST_DESKTOPS=stand-in: computers that only pretend,
 * for the Test Preview (tests/support/browserTestServers.mjs), so a browser test can wake a chat's computer, take it over and
 * hand it back, browse, sign in and teach on it with no desktop, browser or sandbox started on the test host. Null
 * otherwise, and computers are real.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @returns {null | ((dependencies: { changed: Function, store: Function }) => object)} createComputers's createManager
 */
export function standInDesktops(env) {
  if (String(env.MERCBOT_TEST_DESKTOPS || "").trim() !== "stand-in" || isStagingOrProduction(env)) return null;
  return createStandInDesktops;
}

/**
 * The stand-in computers, as createComputerManager answers them: each is asleep until woken, then awake on a blank
 * page, with a plain screenshot and no live screen; whatever it's asked to do succeeds without doing anything.
 * @param {object} dependencies
 * @param {(computerId: string, status: object) => Promise<unknown>} dependencies.changed tells the computers a status
 * @param {(computerId: string, jpeg: Buffer) => Promise<unknown>} dependencies.store keeps a screenshot
 */
function createStandInDesktops({ changed, store }) {
  const computers = new Map();
  const status = (computerId) => ({ state: computers.get(computerId)?.state || "asleep", url: computers.get(computerId)?.url || "", error: "" });
  // Every page it opens answers, as a page that exists does.
  const page = async (computerId, url, title) => ({ url, title, text: "", status: 200, screenshot: await store(computerId, SCREEN) });

  async function wake(computerId) {
    if (computers.get(computerId)?.state !== "awake") {
      computers.set(computerId, { state: "awake", url: "about:blank", recording: null, tabs: ["about:blank"], current: 0 });
      await changed(computerId, status(computerId));
    }
    return { computerId, profile: null };
  }

  async function sleep(computerId) {
    computers.set(computerId, { state: "asleep", url: "", recording: null });
    await changed(computerId, status(computerId));
  }

  // Its tabs are addresses, the bot's one of them (`current`), as the real computer's are (D-186).
  const tabList = (computer) => computer.tabs.map((url, index) => ({ tab: index + 1, title: "A page", url, current: index === computer.current }));

  async function browse(computerId, url, { newTab = false } = {}) {
    await wake(computerId);
    const computer = computers.get(computerId);
    if (newTab) {
      computer.tabs.push(String(url));
      computer.current = computer.tabs.length - 1;
    } else {
      computer.tabs[computer.current] = String(url);
    }
    computer.url = String(url);
    return { ...(await page(computerId, String(url), "A page")), tabs: tabList(computer) };
  }

  async function tabs(computerId, { action = "list", tab } = {}) {
    await wake(computerId);
    const computer = computers.get(computerId);
    const index = Number(tab) - 1;
    if (action !== "list" && !computer.tabs[index]) throw new Error(`There's no tab ${tab}: the browser has ${computer.tabs.length} open.`);
    if (action === "switch") computer.current = index;
    if (action === "close" && computer.tabs.length === 1) throw new Error("That's the only tab open: it stays.");
    if (action === "close") {
      computer.tabs.splice(index, 1);
      computer.current = Math.min(computer.current, computer.tabs.length - 1);
    }
    computer.url = computer.tabs[computer.current];
    return { tabs: tabList(computer) };
  }

  async function startSignIn(computerId, url) {
    await wake(computerId);
    return page(computerId, String(url), "Sign in");
  }

  async function fill(computerId, { url = "", ...values } = {}) {
    await wake(computerId);
    return { filled: Object.keys(values).filter((field) => values[field]), url: url || status(computerId).url };
  }

  async function screenshot(computerId) {
    await wake(computerId);
    return store(computerId, SCREEN);
  }

  async function startRecording(computerId) {
    await wake(computerId);
    computers.get(computerId).recording = Date.now();
  }

  function stopRecording(computerId) {
    const started = computers.get(computerId)?.recording;
    if (!started) return null;
    computers.get(computerId).recording = null;
    return { seconds: Math.round((Date.now() - started) / 1000), events: [] };
  }

  async function open(computerId) {
    await wake(computerId);
    return status(computerId);
  }

  // There's no live screen to watch, and nothing to act on, sign in to, hold or put away. Text typed into a field is
  // all the field holds after.
  const noScreen = () => null;
  const acted = async (_computerId, _instruction, typing = null) => ({ success: true, ...(typing?.text ? { field: typing.text } : {}) });
  const signInPage = async (computerId) => ({ url: status(computerId).url, inChain: false, startedFrom: "" });
  const nothing = async () => {};

  return Object.freeze({
    wake,
    sleep,
    reset: sleep,
    screen: noScreen,
    browse,
    tabs,
    startSignIn,
    act: acted,
    fill,
    signInPage,
    endSignIn: nothing,
    screenshot,
    startRecording,
    stopRecording,
    hold: nothing,
    open,
    status,
    shutdown: nothing
  });
}
