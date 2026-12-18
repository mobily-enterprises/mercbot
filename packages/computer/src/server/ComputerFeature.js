import { defineFeature } from "@jskit-ai/kernel/server/features";
import { COMPUTER_FILTERS, SERVER_FILTERS, TICKET_FILTERS } from "./computerRecords.js";
import { createComputers, LOG_COMPUTER_EVENTS, PLACE_HERE } from "./computers.js";
import { registerRoutes } from "./registerRoutes.js";
import { attachVncBridge } from "./vncBridge.js";
import { standInDesktops } from "./standInDesktops.js";
import { START_FILTERS } from "./computerStarts.js";
import {
  chatBrowserStateResource,
  chatComputerResource,
  chatComputerTicketResource,
  computerStartResource,
  mercbotServerResource,
  mercbotSettingResource
} from "./tableResources.js";

/** The bots' chat rule over a row's chat (`field`). @param {string} field */
const chatRow = (field) => function chatRow({ requires, ...args }) {
  return requires.records.rules.chatRule(args, field);
};

/** The tables the computer feature owns, with their search entries. */
export const COMPUTER_OWNS = Object.freeze([
  // A chat's computer, its saved browser and its screen tickets are read by whoever may read that chat (D-112, D-197).
  { resource: chatComputerResource, searchSchema: COMPUTER_FILTERS, rowPolicy: chatRow("id") },
  { resource: chatBrowserStateResource, rowPolicy: chatRow("id") },
  { resource: chatComputerTicketResource, searchSchema: TICKET_FILTERS, rowPolicy: chatRow("conversationId") },
  // Its starts (D-280), read by whoever may read that chat too.
  { resource: computerStartResource, searchSchema: START_FILTERS, rowPolicy: chatRow("conversationId") },
  { resource: mercbotServerResource, searchSchema: SERVER_FILTERS },
  mercbotSettingResource
]);

/**
 * Serves `computers`' screens and browsers through `fastify`'s own server (D-68) and puts them away as it closes (D-19).
 * Live screens and `streams` end first, so pages reconnect to another server. Every computer here is then put away,
 * its browser saved, before the server waits for its connections to end: Puppeteer and Stagehand reach each browser
 * through this same server, so it can't close while a computer is awake, and a put-away left until it had closed never
 * came.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeFastify} fastify
 * @param {import("./types.js").Computer} computers
 * @param {Set<import("node:http").ServerResponse>} streams The computers' live status streams.
 */
export function serveComputers(fastify, computers, streams) {
  const closeScreens = attachVncBridge(fastify.server, computers);
  const closeBrowsers = computers.attachBrowserBridge(fastify.server);
  fastify.addHook("preClose", async () => {
    closeScreens();
    for (const stream of streams) stream.end();
    await computers.shutdown();
    closeBrowsers();
  });
}

// Each chat's computer (D-197), on whichever server runs it (D-15), with its routes and live screens. A computer runs on
// the server that needs it, unless a feature says where computers run (`mercbot.computer-placement`, D-85). A computer put
// to sleep to make room, or one that couldn't start, goes to `mercbot.computer-events` when a feature listens, and to the
// server log otherwise (D-88).
const ComputerFeature = defineFeature({
  id: "mercbot.computer",
  domain: "computer",
  owns: COMPUTER_OWNS,
  systemScope:
    "run bot computers on whichever server holds them: their state, saved browsers and screen tickets, by conversation, for every home, with no request",
  requires: {
    records: "mercbot.bots.records",
    http: "runtime.http",
    fastify: "runtime.fastify",
    notices: "mercbot.notices",
    files: "mercbot.files",
    meter: "mercbot.meter",
    env: "runtime.env"
  },
  optional: {
    placement: "mercbot.computer-placement",
    events: "mercbot.computer-events",
    // The homes' time zones, which their computers run in (D-310).
    apps: "mercbot.apps"
  },
  provides: {
    computer: "mercbot.computer"
  },
  /**
   * @param {object} capabilities
   * @param {{ directory: object, chats: object, messages: object }} capabilities.records mercbot.bots.records
   * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} capabilities.http
   * @param {import("@jskit-ai/kernel/server/types").RuntimeFastify} capabilities.fastify
   * @param {import("@local/notices/server/types").Notices} capabilities.notices
   * @param {import("@local/files/server/types").Files} capabilities.files
   * @param {import("@local/account/server/types").Meter} capabilities.meter
   * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} capabilities.env
   * @param {import("./types.js").ComputerPlacement | null} capabilities.placement where computers run, when a copy
   *   built on Mercbot says; else `PLACE_HERE`
   * @param {import("./types.js").ComputerEvents | null} capabilities.events who hears when computers run out of room;
   *   else `LOG_COMPUTER_EVENTS`
   * @param {{ homeZone: { zoneOf: (options: object) => Promise<string> } } | null} capabilities.apps the homes' time
   *   zones (D-140), which their computers start in (D-310); UTC without them
   * @param {Record<string, any>} capabilities.resources this feature's handles
   * @param {(reason: string) => object} capabilities.systemContext
   */
  async setup({ records, http, fastify, notices, files, meter, env, placement, events, apps, resources, systemContext }) {
    // The Test Preview's computers pretend (standInDesktops.js); everywhere else they're real.
    const standIn = standInDesktops(env);
    const computers = createComputers({
      resources,
      systemContext,
      directory: records.directory,
      chats: records.chats,
      messages: records.messages,
      env,
      notices,
      files,
      meter,
      placement: placement ?? PLACE_HERE,
      events: events ?? LOG_COMPUTER_EVENTS,
      homeZone: apps?.homeZone ?? null,
      ...(standIn ? { createManager: standIn } : {})
    });
    fastify.addHook("onListen", () => {
      computers.register(fastify.server.address()).catch((error) => {
        fastify.log.error({ err: error }, "This server couldn't register for bot computers.");
      });
    });
    // A move of a home's files puts its computers to sleep first, as they write to its folders (D-80).
    files.moves.whenStarting((homeId) => computers.sleepHome(homeId));
    const streams = new Set();
    serveComputers(fastify, computers, streams);
    const computer = Object.freeze({
      register: computers.register,
      servers: computers.servers,
      answer: computers.answer,
      status: computers.status,
      subscribe: computers.subscribe,
      issueTicket: computers.issueTicket,
      findScreen: computers.findScreen,
      screenshotData: computers.screenshotData,
      sweepFiles: computers.sweepFiles,
      // A deleted chat's computers and folders go with it (chatMembers).
      chatRemoved: computers.chatRemoved,
      chatsRemoved: computers.chatsRemoved,
      // A person takes over a chat's computer and hands it back (D16); what's signed in on it (D14).
      takeOver: computers.takeOver,
      handBack: computers.handBack,
      // A paste the person in control types into it: its line in the chat (D-282).
      pasted: computers.pasted,
      noteSignIn: computers.noteSignIn,
      wake: computers.wake,
      // A person's Retry of a start under way or failed, taken once across servers (D-280).
      retry: computers.retry,
      sleep: computers.sleep,
      // A move of a home's files puts its awake computers to sleep first (D-80).
      sleepHome: computers.sleepHome,
      reset: computers.reset,
      // Which of some chats have a computer to reset (Settings → Reset).
      existing: computers.existing,
      browse: computers.browse,
      tabs: computers.tabs,
      startSignIn: computers.startSignIn,
      signInPage: computers.signInPage,
      endSignIn: computers.endSignIn,
      act: computers.act,
      fill: computers.fill,
      screenshot: computers.screenshot,
      hold: computers.hold,
      open: computers.open,
      startRecording: computers.startRecording,
      stopRecording: computers.stopRecording,
      code: computers.code,
      onCodingEnd: computers.onCodingEnd,
      // A held computer's bot is told its hold ends soon (D-153).
      onHoldEnding: computers.onHoldEnding
    });
    registerRoutes(http, { computer, files, records, streams, meter });
    return { computer };
  }
});

export { ComputerFeature };
