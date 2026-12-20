// The type of the `mercbot.integrations` capability, for features that require it, and of
// `mercbot.integrations.bridged-sign-ins`, which the integrations feature reads when a feature provides it.

/** @typedef {ReturnType<typeof import("./integrationsService.js").createIntegrationsService>} Integrations */
/** @typedef {ReturnType<typeof import("./accounts.js").createAccounts>} Accounts */
/** @typedef {ReturnType<typeof import("./oauth.js").createOAuth>} OAuthClient */
/** What people asked accounts' event streams to watch (D-265). */
/** @typedef {ReturnType<typeof import("./connectorWatches.js").createConnectorWatches>} ConnectorWatches */
/**
 * An account that turned connected, as `connections.whenConnected` listeners are told of it: its app, who added it, and
 * its home, whose account it is (D-111).
 * @typedef {{ pluginId: string, userId: string, homeId: string }} Connection
 */
/** @typedef {(connection: Connection, txOptions: object) => Promise<(() => Promise<void>) | void>} ConnectedListener */
/**
 * The bridge connections this copy lends its registered apps' sign-ins to (`mercbot.integrations.bridged-sign-ins`), as
 * `connections.startBridgedSignIn` made them: `pluginOf` answers the app a connection is for (null when it's gone), and
 * `signedIn` keeps what a finished sign-in gave it, its tokens already sealed, bound to that connection's id
 * ("bridged_sign_ins:tokens", sealedAt.js): whoever keeps them hands them back with that id (`connections.bridgedToken`,
 * and `bridgeConnectionId` to `connections.withdrawAll`), and may add their column to the account's re-seal upkeep.
 * @typedef {{
 *   pluginOf: (connectionId: string, options: object) => Promise<string | null>,
 *   signedIn: (connectionId: string, signIn: { tokens: object, label: string | null }, options: object) => Promise<void>
 * }} BridgedSignIns
 */

export {};
