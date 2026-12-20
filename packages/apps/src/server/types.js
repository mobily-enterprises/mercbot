// The type of the `mercbot.apps` capability, for features that require it, and of its parts.

/** @typedef {ReturnType<typeof import("./appsRuntime.js").createAppsRuntime>} Apps */
/** @typedef {ReturnType<typeof import("./anyapi.js").createAnyapi>} Anyapi */
/** @typedef {ReturnType<typeof import("./registry.js").createRegistry>} Registry */
/** @typedef {ReturnType<typeof import("./dataGate.js").createDataGate>} DataGate */
/** @typedef {ReturnType<typeof import("./practice.js").createPractices>} Practices */
/** @typedef {ReturnType<typeof import("./apps.js").createApps>} AppStore */
/** @typedef {ReturnType<typeof import("./appJobs.js").createAppJobs>} AppJobs */
/** @typedef {ReturnType<typeof import("./runtime.js").createRuntime>} AppRuntime */
/** @typedef {ReturnType<typeof import("./trial.js").createTrial>} Trial */
/** @typedef {ReturnType<typeof import("./appTests.js").createAppTests>} AppTests */
/** @typedef {ReturnType<typeof import("./views.js").createViews>} Views */
/** @typedef {ReturnType<typeof import("./scripts.js").createScripts>} Scripts */
/** @typedef {ReturnType<typeof import("./appsRepository.js").createAppsRepository>} AppsRepository */
/** @typedef {ReturnType<typeof import("./scriptPool.js").createScriptPool>} ScriptPool */
/** @typedef {ReturnType<typeof import("./webAccess.js").createWebAccess>} WebAccess */

export {};

/**
 * Connected apps for scripts (D-136): the bots' `mercbot.app-connected`, described here since apps can't import bots.
 * `run` acts as the person of `call`; `mode` "button" may change things, "read" only reads. Refusals throw with a `code`.
 * @typedef {{
 *   usable: (pluginId: string) => boolean,
 *   choices: (call: object) => Promise<Array<{ id: string, name: string }>>,
 *   actions: (call: object, allowed: string[]) => Promise<Array<{ app: string, action: string, name: string }>>,
 *   run: (call: object, request: { app: string, action: string, input?: object, account?: string }, mode: "button" | "read",
 *     outcome?: object, asks?: ((actionId: string, args: object) => Promise<object>) | null) => Promise<unknown>,
 *   builderTakesOver: (call: object, turn: { chatId: string, text: string }) => Promise<{ messageId: string | null }>,
 *   botName: (slug: string) => string | null,
 *   botFace: (slug: string) => { slug: string, name: string, color: string, shape: string } | null
 * }} AppConnected
 */

/**
 * Proposing an app to BotApps (D-300): `mercbot.app-proposals`, offered by a copy that files proposals itself (with
 * its own GitHub key, which other copies never hold), else Mercbot's own sender (proposalSender.js). `propose` files one
 * proposal and answers where it can be followed, or `{ url: null, number: null, logged: true }` when it only logged it
 * (outside production), or throws with its words. A proposal is only the app's design, written as a ready-made
 * app's file (appAsTemplate.js): never a record, a home's people beyond the proposer, or any key.
 * @typedef {{
 *   propose: (proposal: AppProposal, context: AppProposalContext) =>
 *     Promise<{ url: string, number: number } | { url: null, number: null, logged: true }>
 * }} AppProposals
 */

/**
 * @typedef {{
 *   kind: "new" | "improvement",
 *   key: string,
 *   improves: string | null,
 *   name: string,
 *   description: string,
 *   template: object
 * }} AppProposal
 */

/**
 * Who proposes, from where: the home, the owner or admin sending it, and the Mercbot release it comes from.
 * @typedef {{
 *   homeId: string,
 *   homeName: string,
 *   by: { id: string, name: string, email: string },
 *   mercbotVersion: string
 * }} AppProposalContext
 */
