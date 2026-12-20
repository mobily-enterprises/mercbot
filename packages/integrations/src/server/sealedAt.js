import { sealedColumn } from "@local/account/vault-crypto";

// Where connected accounts' secrets are sealed (the account's sealed values, `mercbot.account`'s `sealed`): each value
// bound to its row, as `place` and the row's id, or the key that names the row for good. A sign-in's verifier
// (oauth_states) lives at most SIGN_IN_MINUTES, so it isn't sealed again: one sealed before is gone within the quarter
// hour. Every other column is kept sealed as the keeper in use seals now by the account's re-seal upkeep.

export const SEALED_AT = Object.freeze({
  /** A connected account's keys and API credentials, by its id. */
  tokens: "plugin_accounts:tokens",
  /** The keys of a sign-in this copy lends a linked copy (`mercbot.integrations.bridged-sign-ins`), by its connection's id. */
  lentTokens: "bridged_sign_ins:tokens",
  /** A sign-in's PKCE verifier, by its state. */
  verifier: "oauth_states:verifier",
  /** A key kept to withdraw again (D-315), by its id. */
  revocation: "plugin_revocations:token",
  /** The client this copy registered with an app that hosts its own connection point (D-34), by its registration key. */
  connectorClient: "connector_apps:client",
  /** This copy's install token at its hub, and the link request waiting for approval (D-31), by the link's id. */
  linkToken: "bridge_link:token",
  linkPending: "bridge_link:pending"
});

/**
 * How integrations seal and open their secrets with the account's sealed values: `sealed(value, place, row)` and
 * `opened(sealed, place, row)` (SEALED_AT's places), and `accountTokens`, a connected account's keys sealed for its row
 * and opened on it. While this copy can't seal (`canSeal`: no sealed values, or no key keeper), each answers `refused()`.
 * @param {import("@local/account/server/types").SealedValues | null} sealedValues
 * @param {() => never} refused throws the refusal
 */
export function sealingWith(sealedValues, refused) {
  const canSeal = () => Boolean(sealedValues?.ready);
  const sealed = async (value, place, row) => (canSeal() ? sealedValues.seal(value, place, String(row)) : refused());
  const opened = async (value, place, row) => (canSeal() ? sealedValues.open(value, place, String(row)) : refused());
  const accountTokens = Object.freeze({
    seal: (accountId, value) => sealed(value, SEALED_AT.tokens, accountId),
    open: (accountId, value) => opened(value, SEALED_AT.tokens, accountId)
  });
  return Object.freeze({
    canSeal,
    sealed,
    opened,
    accountTokens
  });
}

/**
 * The integrations' sealed columns, for the re-seal upkeep: read and written with this feature's own handles.
 * @param {Record<string, any>} resources this feature's handles
 * @param {(reason: string) => object} systemContext
 * @returns {Array<import("@local/account/server/types").SealedColumn>}
 */
export function integrationsColumns(resources, systemContext) {
  const options = () => ({ context: systemContext("seal again the connected accounts' secrets as the key keeper in use seals now") });
  return [
    sealedColumn({ name: "plugin_accounts.tokens", handle: resources.pluginAccounts, field: "tokens", place: SEALED_AT.tokens, options }),
    sealedColumn({ name: "plugin_revocations.token", handle: resources.pluginRevocations, field: "token", place: SEALED_AT.revocation, options }),
    sealedColumn({
      name: "connector_apps.client",
      handle: resources.connectorApps,
      field: "client",
      place: SEALED_AT.connectorClient,
      rowOf: (record) => String(record.pluginId),
      fields: ["pluginId"],
      options
    }),
    sealedColumn({ name: "bridge_link.token", handle: resources.bridgeLink, field: "token", place: SEALED_AT.linkToken, options }),
    sealedColumn({ name: "bridge_link.pending", handle: resources.bridgeLink, field: "pending", place: SEALED_AT.linkPending, options })
  ];
}
