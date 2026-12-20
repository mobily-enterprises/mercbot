import { createConnections } from "../../packages/integrations/src/server/connections.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { createSealedValues } from "../../packages/account/src/server/sealedValues.js";

/**
 * The account's sealed values (sealedValues.js) as a server with `env` builds them without OpenBao: Mercbot's own keeper
 * under its MERCBOT_VAULT_KEY (none without it, so nothing seals). The columns its owners add are kept in `columns`.
 * @param {Record<string, unknown>} env
 */
export function sealedValuesFor(env) {
  const columns = [];
  const values = createSealedValues({ keeper: null, localKeeper: createLocalKeeper(env), env });
  return Object.freeze({ ...values, addColumn: (column) => columns.push(column), columns });
}

/**
 * Connected accounts (connections.js) as IntegrationsFeature builds them, with the account's sealed values for `env`
 * (sealedValuesFor) unless the test gives its own `sealedValues`.
 * @param {Parameters<typeof createConnections>[0]} dependencies
 */
export function connectionsWith(dependencies) {
  return createConnections({ sealedValues: sealedValuesFor(dependencies.env ?? {}), ...dependencies });
}
