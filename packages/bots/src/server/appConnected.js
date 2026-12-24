import { z } from "zod";
import { buildAccountTools } from "./accountTools.js";
import { ACTIONS, changesAccount } from "./botActions.js";
import { ConnectedAppError, appBusy, connectedAccounts, personWords, turnPerson } from "./connectedApps.js";
import { buildConnectorTools } from "./connectorTools.js";
import { inTime } from "./botTools.js";
import { ATTACH_MAX } from "./mailTools.js";
import { createCallerReaders } from "./records/recordRows.js";

// Connected apps for apps' scripts (D-136): the very tools a bot uses, built for one person with no chat, so every rule
// they keep holds here too: the accounts the call's person reaches (D-111), Sedna only as their confirmed Sedna user
// (D-94), sign-in codes hidden from mailboxes not their own, the actions they switched off in Connect apps, each
// account's pace (D-96) and a test copy logging what it would change (D-69). Nothing reaches a chat: no status lines,
// no cards. A change is tried only when the person pressed the app's button (`mode: "button"`, the press is their asking
// for it), and then goes through their approval rules as a bot's does (approvals.decide): one the rules would ask about
// isn't made, but waits (`outcome.waiting`) for the person to confirm the question it asks, and runConfirmed makes it
// then. A mailbox or calendar someone else in the home connected is used as freely as the person's own (D-111, 21 Dec
// 2026): the same rules decide, and the person asked is whoever pressed. A job or a screen only reads (`mode: "read"`).
// The answers are the tools' own data, the words from outside as the app sent them: a script keeps them in records, and
// its AI work marks them as information only (appAiWork.js).

/**
 * A person's words shown on their own, as a sentence: some are written to follow "It wasn't sent:" on a card ("you
 * aren't matched to a Sedna user…"), and a script or a layer shows them alone.
 * @param {string} words
 */
const shownAlone = (words) => words.charAt(0).toUpperCase() + words.slice(1);

/** What a script's connected-app call refused, in words for the app's people, with a code for the script. */
export class AppConnectedError extends Error {
  /**
   * @param {string} message
   * @param {string} code
   */
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

// The bots' actions that aren't for apps: a draft card in a chat for the person to send, a routine's own feed, and the
// ones that keep a copy among a bot's files or send one of them, which an app has none of.
const NOT_FOR_APPS = new Set([
  "show_draft",
  "send_draft",
  "sedna_draft",
  "sedna_inbox",
  "drive_read.download",
  "drive_read.export",
  "save_to_drive",
  "sedna_attachments.save",
  "sedna_attachments.save_all",
  "sedna_mail.attach"
]);

// What a job or a screen is told when what it ran asked a connected app for a change: the tool's own throw, or, where a
// tool turns it into an answer, the check after it.
const READS_ONLY = "Only a button someone presses can change anything in a connected account; a job or a screen only reads.";

/** The action ids an app of the catalogue offers, each `tool` or `tool.action`. */
const actionIds = (entry) => (entry.actions || []).map((action) => action.id);

/** The tool an action id (`tool` or `tool.action`) belongs to. */
const toolOf = (actionId) => String(actionId).split(".")[0];

// A tool's inputs a script never gives: the chat's status line and approval words, and the action, named in its id.
const NOT_SCRIPT_INPUTS = new Set(["statusLine", "acknowledgement", "personAsked", "action"]);

/** A tool's inputs in one line for the Builder, "query?: string, to: string[]" (? when optional). */
function inputLine(tool) {
  const schema = tool.inputSchema ? z.toJSONSchema(tool.inputSchema) : {};
  const required = new Set(schema.required || []);
  const typeOf = (property) =>
    property.enum
      ? property.enum.map((value) => JSON.stringify(value)).join(" | ")
      : property.type === "array"
        ? `${property.items?.type || "any"}[]`
        : property.type || "any";
  return Object.entries(schema.properties || {})
    .filter(([name]) => !NOT_SCRIPT_INPUTS.has(name))
    .map(([name, property]) => `${name}${required.has(name) ? "" : "?"}: ${typeOf(property)}`)
    .join(", ");
}

/** Whether apps may use an action of an app: OneDrive's documents are Word files a bot's office makes. */
const forApps = (appId, actionId) =>
  !NOT_FOR_APPS.has(actionId) && !NOT_FOR_APPS.has(toolOf(actionId)) && !(appId === "onedrive" && actionId === "create_drive_document");

/** Whether an app's action takes files of its records (`attach`, D-140): a Gmail, Outlook or Email draft made or changed. */
const takesAttach = (appId, actionId) =>
  ["gmail", "outlook", "email"].includes(appId) && ["mail_drafts.create", "mail_drafts.update"].includes(actionId);

/**
 * @param {object} dependencies
 * @param {import("@local/integrations/server/types").Integrations} dependencies.integrations
 * @param {{ findById: (userId: string, options: object) => Promise<{ email?: string } | null> }} dependencies.profiles
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {import("./types.js").BotRecords} dependencies.records
 * @param {import("@local/apps/server/types").Apps} dependencies.apps
 * @param {{ decide: (action: string, how: { reversible?: boolean }, options: object) => Promise<"ask" | "allow"> }}
 *   dependencies.approvals the person's approval rules (approvals.js), as a bot's changes go through them
 * @param {import("@local/account/server/types").Meter} dependencies.meter what matching those rules uses is recorded with
 */
export function createAppConnected({ integrations, profiles, env, records, apps, approvals, meter }) {
  const { homeOf } = createCallerReaders();
  /** Whether an app of the catalogue is one apps' scripts can use: it has actions for apps, or brings its own. */
  function usable(appId) {
    const entry = integrations.app(String(appId || ""));
    return Boolean(entry && (entry.mcp || actionIds(entry).some((id) => forApps(entry.id, id))));
  }

  /** The catalogue entry of an app a script names, by id; refused when it isn't one apps can use. */
  function appEntry(appId) {
    if (!usable(appId)) throw new AppConnectedError(`"${appId}" isn't one of the apps in Connect accounts.`, "apps_connected_unknown");
    return integrations.app(String(appId));
  }

  /** The home's connected apps an app's scripts could be allowed, `{ id, name }`, for its owners and admins to choose. */
  async function choices(call) {
    const { connected } = await integrations.toolSwitches(call);
    return connected.filter(usable).map((id) => ({ id, name: integrations.appName(id) }));
  }

  /** Integrations as the tools see them, kept to one app's accounts. */
  const oneAppOf = (appId) => Object.freeze({
    ...integrations,
    reachableAccounts(options, filters = {}) {
      const pluginIds = (filters.pluginIds || [appId]).filter((pluginId) => pluginId === appId);
      return pluginIds.length ? integrations.reachableAccounts(options, { ...filters, pluginIds }) : Promise.resolve([]);
    }
  });

  // This copy's own origin, as appWebhooks.js addresses its hooks (APP_PUBLIC_URL, else this server's port): the only
  // place a script points a calendar's notices at (calendarTools.js watch, 2026-12-06); "" when it isn't an address.
  const hooksAt = (() => {
    try {
      return new URL(String(env?.APP_PUBLIC_URL || `http://localhost:${env?.PORT}`)).origin;
    } catch {
      return "";
    }
  })();

  /**
   * A change's context, as an approval card's gives it: the person's call, one app's accounts, no chat or files, and the
   * apps its action is switched off for in Connect apps (`skip`), as they are when it's made. A send or change: an account
   * its connector keeps for themselves is used only for them (`changes`; `writing`, whom it's for, as toolsFor's).
   */
  const changeContext = (call, appId, skip, writing = {}) => ({
    call,
    skip,
    changes: true,
    ...writing,
    env,
    integrations: oneAppOf(appId),
    apps,
    work: records.work,
    bots: records.bots,
    userId: turnPerson(call),
    files: null,
    place: null,
    // A script has no chat and no action line to show an app's link on (D-265).
    showsLinks: false,
    // No mailbox is the person's own to a script: an email with a sign-in code or link isn't forwarded (mailTools.js).
    script: true
  });

  /**
   * The tools of one person's call, kept to one app: they see that app's accounts only, so a call for Gmail never reads
   * or changes an Outlook mailbox, though both are mail. `mode` decides what a change does.
   * @param {Record<string, object>} [extra] what a change of an action id takes besides the tool's own input: an app's
   *   mail draft's files of its records (`attach`, D-140), which a bot's tool doesn't offer
   * @param {((actionId: string, args: object) => Promise<object>) | null} [asks] a bot's app_call's turn asking (run)
   * @param {string} [writer] who a change is for when that isn't the call's person (run's `writer`)
   */
  async function toolsFor(call, appId, mode, outcome, known = null, extra = {}, asks = null, writer = undefined) {
    const switches = known || (await integrations.toolSwitches(call));
    const oneApp = oneAppOf(appId);
    const writing = writer === undefined ? {} : { writer: String(writer ?? "") };
    // `script`: no mailbox is the person's own to a script (connectedApps.js `connectedAccounts`), so its reads never
    // show a sign-in code or link: what it reads, the home's code can keep in a shared table or its run's log.
    // `hooksAt`: this copy's own origin, the only one a script's calendar watch may name.
    // `changes`: a send or change never uses an account its connector keeps for themselves, unless the person it's for
    // (`writer`: a layer's write-through names who made the change; else the call's person) is them.
    const appFor = (toolId) => ({
      integrations: oneApp, call, skip: switches.skip[toolId] || [], script: true, hooksAt, changes: changesAccount(toolId), ...writing
    });
    // The tools' own record of what they tried (reads among them, as a bot's reply checks it), and the changes asked for.
    const attempted = [];
    const asked = [];
    // A change the tools asked for: refused unless the person pressed the button (run names the refusal, since the tools
    // turn what they throw into an answer); then made, or kept waiting when their approval rules would ask first.
    async function attempt(actionId, input) {
      attempted.push(actionId);
      asked.push(actionId);
      if (mode !== "button") throw new AppConnectedError(READS_ONLY, "apps_connected_write_refused");
      const action = ACTIONS[actionId];
      // A pressed button's change is its person's own, but one the calendar or contacts layer makes for a bot or a script
      // says it isn't (layerAccess.js layerAsk), and waits for the yes their rules ask for.
      const args = { ...input, ...(extra[actionId] || {}), personAsked: input.personAsked !== false };
      // A bot's app_call: its turn asks and makes it, as its own change (run's `asks`).
      if (asks) {
        const answer = await asks(actionId, args);
        if (answer.status === "done") outcome.made.push(actionId);
        return answer;
      }
      // An action that always asks never goes by the rules (D-95). Matching the person's rules to the change is an AI
      // call, for the home and the person who pressed (D-73).
      const decision = action.alwaysAsks
        ? "ask"
        : await meter.track({ userId: turnPerson(call), workspaceId: homeOf(call), turnId: null, purpose: "button_rules" }, () =>
          approvals.decide(action.describe(args), { reversible: action.reversible(args) }, call));
      if (decision === "ask") {
        outcome.waiting.push({ actionId, args, question: action.question(args) });
        return { status: "waiting_for_approval", note: "Nothing has been done yet: the person is asked to confirm it." };
      }
      const { result } = await action.run(changeContext(call, appId, switches.skip[actionId] || [], writing), args);
      outcome.made.push(actionId);
      return { status: "done", ...(result ? { result } : {}) };
    }
    const quiet = async () => {};
    const tools = {
      ...buildAccountTools({
        profiles,
        turns: records.turns,
        call,
        integrations: oneApp,
        userId: turnPerson(call),
        conversationId: null,
        files: null,
        place: null,
        office: null,
        saved: new Set(),
        removed: switches.removed,
        connectedApps: switches.connected,
        appFor,
        attempt,
        attempted,
        postLead: quiet,
        inTime,
        // A script's data is what the app sent, as the app's records keep it; its AI work marks it as information only
        // (appAiWork.js), as a bot's turn marks it.
        untrusted: (text) => text,
        untrustedMail: (text) => text,
        before: [],
        after: [],
        // What it refuses, people read (in the app, or as a linked calendar's or address book's problem): their words.
        forPerson: true
      }),
      // A script has no chat to show an app's link in (D-265): the app is told no.
      ...buildConnectorTools({ integrations: oneApp, call, attempt, postLead: quiet, showLink: async () => false, forPerson: true })
    };
    return { tools: Object.values(tools), asked, connected: switches.connected };
  }

  /**
   * The actions a script may call in the apps it's allowed (`allowed`, plugin ids), for the call's person: the connected
   * ones only, each `{ app, action, name }`. A connector that brings its own actions lists them from the app.
   */
  async function actions(call, allowed) {
    const switches = await integrations.toolSwitches(call);
    const listed = [];
    for (const pluginId of allowed.filter((id) => switches.connected.includes(id))) {
      const entry = integrations.app(pluginId);
      if (!entry) continue;
      for (const action of entry.actions || []) {
        if (!forApps(pluginId, action.id) || (switches.skip[action.id] || []).includes(pluginId)) continue;
        listed.push({ app: pluginId, action: action.id, name: action.name });
      }
      if (entry.mcp) listed.push({ app: pluginId, action: "*", name: `${entry.name}: its own actions (connected.run with their names)` });
    }
    return listed;
  }

  /**
   * One action of a connected app, as the call's person: `{ app, action, input, account }`. Answers the tool's answer;
   * refusals throw AppConnectedError. A send or change through an account its connector keeps for themselves is refused
   * unless the person it is for connected it (connectedApps.js connectedAccounts): the call's person, or `writer`, who
   * made a change a linked calendar's layer passes on as the person who linked it (layerWrites.js).
   * @param {object} call the person's call options (a member's, or the job's person's)
   * @param {{ app: string, action: string, input?: object, account?: string, writer?: string }} request
   * @param {"button" | "read"} mode
   * @param {{ made: string[], waiting: Array<{ actionId: string, args: object, question: string }> }} [outcome] gets the
   *   bots' action id of each change made, for the app's activity, and each change waiting for the person to confirm
   * @param {((actionId: string, args: object) => Promise<object>) | null} [asks] for a bot's app_call (D-164), its turn's
   *   own attempt (botTools.js), which a change goes to instead of the button's confirm: it asks as a press would, on a
   *   card in the chat for the person the turn works for, and never as the person's own request in work another bot
   *   asked for or a routine's run (D-46, D-94); nothing is made until they say yes
   */
  async function run(call, { app, action, input = {}, account = "", writer }, mode, outcome = { made: [], waiting: [] }, asks = null) {
    const entry = appEntry(app);
    const { attach, ...rest } = input || {};
    input = rest;
    const extra = attachOf(entry.id, String(action), attach);
    const { tools, asked, connected } = await toolsFor(call, entry.id, mode, outcome, null, extra, asks, writer);
    if (!connected.includes(entry.id)) {
      throw new AppConnectedError(`No ${entry.name} account is connected yet: one is added in Connect accounts.`, "apps_connected_not_connected");
    }
    const byId = (id) => tools.find((tool) => tool.id === id);
    let tool;
    let args;
    if (entry.mcp && !actionIds(entry).includes(String(action))) {
      tool = byId("use_connected_app");
      // A script writes no words of what it does, which the tool asks of a bot: the action's own name says it.
      args = { app: entry.name, action: String(action), input, account, summary: `use ${String(action)}`.slice(0, 200), personAsked: true };
    } else {
      const toolId = toolOf(action);
      if (!actionIds(entry).includes(String(action)) || !forApps(entry.id, String(action))) {
        throw new AppConnectedError(`${entry.name} has no action "${action}" that apps can use.`, "apps_connected_no_action");
      }
      tool = byId(toolId);
      const sub = String(action).includes(".") ? String(action).slice(toolId.length + 1) : null;
      // A pressed button is the person asking (D-136): its change is theirs unless the script or a layer says it isn't
      // (`personAsked: false`), as the tools take a missing one for false. A bot's app_call (`asks`) is the bot's doing,
      // and counts only as its turn says (botTools.js asTurnSays).
      const pressed = asks ? {} : { personAsked: input.personAsked ?? true };
      args = { ...input, ...(sub ? { action: sub } : {}), ...(account ? { account } : {}), ...pressed };
    }
    if (!tool) {
      throw new AppConnectedError(
        `${entry.name}'s ${action} is switched off for this person in Connect accounts.`,
        "apps_connected_switched_off"
      );
    }
    // A script's input meets the tool's own checks, as a model's call does (JSKIT checks only those): an address with a
    // line break in it would otherwise become a header line of its own, a Bcc nobody was asked about (2026-12-06).
    const checked = tool.inputSchema?.safeParse(args);
    if (checked && !checked.success) {
      const [issue] = checked.error.issues;
      throw new AppConnectedError(
        `${entry.name}'s ${action} doesn't take that input: ${issue.path.join(".") || "input"}: ${issue.message}.`,
        "apps_connected_input_invalid"
      );
    }
    const answer = await runOf(entry, () => tool.execute(checked ? checked.data : args, {}));
    if (asked.length && mode !== "button") {
      throw new AppConnectedError(
        READS_ONLY,
        "apps_connected_write_refused"
      );
    }
    if (answer && typeof answer === "object" && "error" in answer) {
      throw new AppConnectedError(shownAlone(String(answer.error)), "apps_connected_refused");
    }
    return answer;
  }

  /**
   * A tool's run for a script or a layer: its own refusals as they are, an app's in the person's words; any other error
   * is Mercbot's own, its detail only in the server's log, and the people of the app read that it went wrong, never a
   * library's or a provider's words (a linked calendar's problem shows them).
   * @param {{ name: string }} entry the app
   * @param {() => Promise<any>} work
   */
  async function runOf(entry, work) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof AppConnectedError) throw error;
      if (error instanceof ConnectedAppError || appBusy(error) || String(error?.code || "").startsWith("integrations_")) {
        throw new AppConnectedError(shownAlone(personWords(error)), "apps_connected_refused");
      }
      console.error(`${entry.name} failed for an app's script or a layer:`, error);
      throw new AppConnectedError(
        `${entry.name} couldn't be used just now: something went wrong on Mercbot's side, and it's in the server's log. Try again later.`,
        "apps_connected_failed"
      );
    }
  }

  /**
   * An app's mail draft's files (D-140): `attach`, a list of up to ATTACH_MAX { table, id, field }, each a file of a
   * record the person reads, for mail_drafts.create and update of Gmail, Outlook or an Email account only.
   */
  function attachOf(appId, action, attach) {
    if (attach === undefined || attach === null) return {};
    if (!takesAttach(appId, action)) {
      throw new AppConnectedError(
        "attach goes with mail_drafts.create or mail_drafts.update of Gmail, Outlook or an Email account.",
        "apps_connected_attach_invalid"
      );
    }
    const ok = Array.isArray(attach) && attach.length <= ATTACH_MAX && attach.every((ref) => ref?.table && ref?.id && ref?.field);
    if (!ok) {
      throw new AppConnectedError(`attach is a list of up to ${ATTACH_MAX} { table, id, field }, each a record's file.`, "apps_connected_attach_invalid");
    }
    return { [action]: { attach: attach.map((ref) => ({ table: String(ref.table), id: String(ref.id), field: String(ref.field) })) } };
  }

  /**
   * What the Builder writes scripts with (scriptWriter.js): the allowed apps connected for the call's person, each
   * action apps may use with its inputs, one line each. Switches are read once for every app.
   */
  async function guide(call, allowed) {
    const switches = await integrations.toolSwitches(call);
    const lines = [];
    for (const appId of allowed.filter((id) => id !== "ai" && switches.connected.includes(id) && usable(id))) {
      const entry = integrations.app(appId);
      const { tools } = await toolsFor(call, appId, "read", { made: [], waiting: [] }, switches);
      lines.push(`- ${appId} (${entry.name}):`);
      for (const action of entry.actions || []) {
        if (!forApps(appId, action.id) || (switches.skip[action.id] || []).includes(appId)) continue;
        const tool = tools.find((candidate) => candidate.id === toolOf(action.id));
        // An app's mail draft may carry files of its records (D-140), which a bot's tool doesn't offer.
        const attach = takesAttach(appId, action.id) ? `, attach?: { table, id, field }[] (up to ${ATTACH_MAX} record files, 3 MB each)` : "";
        if (tool) lines.push(`  - ${action.id} (${action.name}): { ${inputLine(tool)}${attach} }`);
      }
      if (entry.mcp) lines.push(`  - its own actions: connected.actions() lists them; connected.run("${appId}", name, input)`);
    }
    return lines.join("\n");
  }

  /**
   * Whether the call's person may send or change things with an account of an app (`{ app, account }`, the account by
   * its address or title): refused, in the one sentence that names its connector, when the connector keeps it for
   * themselves and the person isn't them. Asks the app nothing: for linking a calendar to an app's layer, which changes
   * it from then on (homeLayers.js, scriptCalendars.js). Any other refusal (an account not connected) is the link's own
   * to give, as before.
   */
  async function mayChange(call, { app, account = "" }) {
    const entry = appEntry(app);
    try {
      await connectedAccounts({ integrations: oneAppOf(entry.id), call, script: true, changes: true }, entry.id, entry.name, String(account || ""));
    } catch (error) {
      if (error instanceof ConnectedAppError && error.kept) throw new AppConnectedError(personWords(error), "apps_connected_refused");
      if (!(error instanceof ConnectedAppError)) throw error;
    }
  }

  /**
   * A change that waited (run's `outcome.waiting`), once the person confirmed it: made as them, in that app's account.
   * The waiting change is the server's own, kept for them; it must still be one of that app's.
   * @returns {Promise<string>} what was done, in words for them
   */
  async function runConfirmed(call, appId, { actionId, args }) {
    const entry = appEntry(appId);
    const action = Object.hasOwn(ACTIONS, actionId) ? ACTIONS[actionId] : null;
    const ofApp = actionId === "connected_app_change" ? args?.pluginId === entry.id : actionIds(entry).includes(actionId);
    if (!action || !ofApp) throw new AppConnectedError(`${entry.name} has no action "${actionId}" that apps can use.`, "apps_connected_no_action");
    let done;
    try {
      // Connect apps' switches as they are now, not as they were when the button asked for it: an action switched off
      // for this app meanwhile isn't made (connectedApps.js `skip`), and the person reads why.
      const { skip } = await integrations.toolSwitches(call);
      done = await action.run(changeContext(call, entry.id, skip[actionId] || []), args);
    } catch (error) {
      // The app's refusal, a busy app or Connect apps' own (a sign-in that ran out) is the person's to read on the
      // screen they confirmed on, in their own words (personWords), never a failure of the screen.
      const refused = error instanceof ConnectedAppError || appBusy(error) || String(error?.code || "").startsWith("integrations_");
      if (refused) throw new AppConnectedError(shownAlone(personWords(error)), "apps_connected_refused");
      throw error;
    }
    return String(done?.body?.text || "Done.");
  }

  return Object.freeze({
    usable,
    choices,
    actions,
    guide,
    run,
    runConfirmed,
    mayChange
  });
}
