import { resolveActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { retryLostInsertRace } from "@jskit-ai/database-runtime/shared";
import { passedOn, resolveUserScopeValue, resolveWorkspaceScopeValue } from "@jskit-ai/resource-runtime/server";
import { personName } from "@local/homes/server/personName";
import { likeLiteral } from "@local/account/like-literal";
import { IntegrationsError } from "./accounts.js";
import { PACES, paceOf } from "./appRequests.js";
import { resultText } from "./connector.js";
import { managesHome } from "@local/account/manages-home";

/**
 * The search entries plugin_actions_off's owns entry adds: the action a switch is for.
 */
export const ACTION_SWITCH_FILTERS = Object.freeze({
  actionId: { type: "string", actualField: "action_id", filterOperator: "=" }
});

/** A skill the call names that isn't there: deleted meanwhile, often from another tab still showing it. */
const SKILL_GONE = "That skill isn't there any more: it was deleted, perhaps in another tab.";


/**
 * user_skills filters beyond its `search: true` fields.
 * - nameIs: the name, in any case (a skill read, changed or deleted by name);
 * - picked: what the "/" picker's typed text finds (skills.js pickedBy says the same of Mercbot's skills): one or two
 *   letters anywhere in the name or the description, more the start of the name, in any case.
 * - ids: these skills (the ones a message picked).
 */
export const SKILL_FILTERS = Object.freeze({
  ids: { type: "array", actualField: "id", filterOperator: "in", items: { type: "id" } },
  nameIs: {
    type: "string",
    applyFilter(query, name, { column }) {
      query.whereRaw("lower(??) = lower(?)", [column("name"), String(name).trim()]);
    }
  },
  picked: {
    type: "string",
    applyFilter(query, typed, { column }) {
      const text = String(typed).trim().toLowerCase();
      if (!text) return;
      if (text.length > 2) query.whereRaw("lower(??) like ?", [column("name"), `${likeLiteral(text)}%`]);
      else query.whereRaw("lower(?? || ' ' || ??) like ?", [column("name"), column("description"), `%${likeLiteral(text)}%`]);
    }
  }
});

/**
 * An account as Connect apps shows it (D-111): who added it, and whether the call's person may change it (the person
 * who added it, and the home's owners and admins).
 * @param {Record<string, any>} account a record of accounts.reachable, with its tokens
 * @param {Pick<Connections, "lacksAccess" | "github">} connections
 * @param {Map<string, string>} names who added each account
 * @param {object} options the call's
 * @param {import("./types.js").Accounts} accounts
 */
async function toAccount(account, { lacksAccess, github, keyKindOf }, names, options, accounts) {
  // A GitHub account signed in through this copy's GitHub App (D-128): where to choose the repositories it reaches.
  const githubApp = await github.shown(account);
  // Whose key it holds, for an app whose keys follow docs/mcp-keys.md (D-290): a person's own, or the home's.
  const keyKind = await keyKindOf(account);
  const moreAccess = await lacksAccess(account);
  return {
    id: account.id,
    name: account.name,
    // A sign-in started and not finished, or one that was cancelled or refused; or a
    // connected one whose app now asks for more than it was given (D-42).
    status: account.status === "needs-auth" && account.signInState ? account.signInState : moreAccess ? "more-access" : account.status,
    label: account.label || null,
    addedBy: names.get(account.userId) || "",
    addedByYou: account.userId === String(accounts.personOf(options) ?? ""),
    canChange: accounts.mayChange(account, options),
    // Its Request pace (D-96): the one chosen in Connect apps, or Normal.
    pace: paceOf(account),
    // Whether only the person who added it sends or changes things through it (D-319); only they may switch it.
    onlyConnectorWrites: account.onlyConnectorWrites === true,
    // The account's own address, for an app each person reaches at theirs (D-265).
    ...(account.address ? { address: account.address } : {}),
    ...(githubApp ? { github: githubApp } : {}),
    ...(keyKind ? { keyKind } : {})
  };
}

/**
 * Each app's accounts as Connect apps shows them (toAccount), by app id, each one's keys opened on its row.
 * @param {Array<Record<string, any>>} rows records of accounts.reachable, with their tokens
 * @param {Parameters<typeof toAccount>[1]} connections
 * @param {Map<string, string>} names who added each account
 * @param {object} options the call's
 * @param {import("./types.js").Accounts} accounts
 */
async function shownByApp(rows, connections, names, options, accounts) {
  const shown = await Promise.all(rows.map((row) => toAccount(row, connections, names, options, accounts)));
  return Map.groupBy(shown, (_account, n) => rows[n].pluginId);
}

/** The apps whose keys follow docs/mcp-keys.md (D-290), whose accounts say whose key they hold. */
const keyedApps = (catalogue) =>
  new Set(catalogue.filter((entry) => entry.mcp?.actAs === "email" && entry.credentials?.kind === "mcp-key").map((entry) => entry.id));

/**
 * An account read with its tokens, as reachableAccounts answers it: without them, and with `keyKind` where it has one.
 * @param {Record<string, any>} account
 * @param {(account: object) => Promise<string | null>} keyKindOf
 */
async function withKeyKind({ tokens, ...account }, keyKindOf) {
  const keyKind = await keyKindOf({ ...account, tokens });
  return keyKind ? { ...account, keyKind } : account;
}

/**
 * A taught skill as the bots and Connect apps show it.
 * @param {Record<string, any>} record
 */
function toSkill(record) {
  return {
    id: String(record.id),
    name: record.name,
    description: record.description,
    instructions: record.instructions,
    updatedAt: new Date(record.updatedAt).toISOString()
  };
}

/**
 * The home's own part of the whole list's apps (list's `plugins`), for a page that has the catalogue already (served once
 * per release, GET /api/plugins/catalogue): only the apps with something of the home's, each as `{ id, installed,
 * canRemove, accounts, actions?, wanted? }` (actions with the person's switches, for an app that has any). Every other
 * app is as the catalogue has it, not installed, with no accounts, every action on and not wanted; an app that hosts
 * its own connection point (D-34) is here once it has listed its actions, which the catalogue doesn't hold.
 * @param {Array<Record<string, any>>} plugins
 */
export function homePart(plugins) {
  const part = [];
  for (const plugin of plugins) {
    const { id, installed, canRemove, accounts, actions, wanted } = plugin;
    const listed = actions?.length ? actions : null;
    const switched = listed?.some((action) => !action.enabled) || (plugin.mcp && listed);
    if (!installed && !accounts.length && !wanted && !switched) continue;
    part.push({ id, installed, canRemove, accounts, ...(listed ? { actions } : {}), ...(plugin.soon ? { wanted } : {}) });
  }
  return part;
}

// An input named as a secret (D-265): what an app that takes secrets only on its own pages is never sent.
const SECRET_NAME = /secret|passw(or)?d|passphrase|api[_-]?key|private[_-]?key|access[_-]?token|refresh[_-]?token|credential|^token$|^value$/iu;

/**
 * The name of the first input, at any depth, that is named as a secret and holds a value; "" for none. Walked with a
 * list of its own rather than by calling itself, so no depth is too deep to look at.
 * @param {unknown} input
 */
export function secretInput(input) {
  // The entries still to look at, the next one last: depth first, in the order given.
  const left = input && typeof input === "object" ? Object.entries(input).reverse() : [];
  while (left.length) {
    const [name, value] = left.pop();
    if (SECRET_NAME.test(name) && (typeof value === "string" ? value.trim() : typeof value === "number")) return name;
    if (value && typeof value === "object") for (const entry of Object.entries(value).reverse()) left.push(entry);
  }
  return "";
}

/** @typedef {ReturnType<typeof import("./connections.js").createConnections>} Connections */

/**
 * The catalogue's apps looked up, read from no table: `app` an app's entry by its id, `appName` its name and `appNamed`
 * the one a bot names.
 * @param {Array<Record<string, any>>} catalogue
 */
function catalogueLookups(catalogue) {
  /** An app's catalogue entry (its name, logo, colour, sign-in and actions), or null; read from no table. */
  function app(id) {
    return catalogue.find((entry) => entry.id === id) || null;
  }

  /** An app's name, for things that list apps by id (the apps a bot's chat has connected). */
  function appName(id) {
    return app(id)?.name || id;
  }

  /** The app a bot names: by its id or its name, else the first whose name holds the words; or null (a blank name too). */
  function appNamed(wanted) {
    const name = String(wanted || "").trim().toLowerCase();
    if (!name) return null;
    return catalogue.find((entry) => entry.name.toLowerCase() === name || entry.id === name) ||
      catalogue.find((entry) => entry.name.toLowerCase().includes(name)) ||
      null;
  }

  return { app, appName, appNamed };
}

/**
 * Connect apps (D-31, D-33, D-111): the catalogue with the apps on the home's list and the home's
 * accounts, each person's switches on each app's actions, and the skills bots learn. Its `connections`
 * sign accounts in and give bot tools a provider key (accessToken) when they call an app.
 *
 * Every method takes the call's options last: a request's (`request.callOptions()`), or a job's acting for
 * a person (`forWorkspace(home, { actorId })`). The person is the signed-in one, or the one the job
 * acts for.
 * @param {object} dependencies
 * @param {Record<string, any>} dependencies.resources this feature's handles
 * @param {import("./types.js").Accounts} dependencies.accounts
 * @param {import("./catalogue.js").Catalogue} dependencies.catalogue
 * @param {Connections} dependencies.connections
 * @param {import("@jskit-ai/users-core/server/types").UsersProfiles} dependencies.profiles users.profiles
 * @param {(reason: string) => object} dependencies.systemContext the feature's system scope
 * @param {ReturnType<typeof import("./connectorStreams.js").createConnectorStreams>} dependencies.streams the event streams
 *   of the apps that tell of events (D-265)
 * @param {(plugin: object, typed: unknown) => string} dependencies.addressOf the connection point a person gives for an
 *   app each person reaches at their own address (D-265, connector.js connectionPoint), or 400
 * @param {import("./types.js").ConnectorWatches} dependencies.watches what people asked an account's event stream to
 *   watch (D-265)
 */
export function createIntegrationsService({
  resources, accounts, catalogue, connections, profiles, systemContext, streams, addressOf, watches
}) {
  const { homePlugins, userSkills, appInterest, pluginActionsOff } = resources;
  const { app, appName, appNamed } = catalogueLookups(catalogue);

  function plugin(pluginId) {
    const found = app(pluginId);
    if (!found) throw new IntegrationsError(404, "That app isn't in the catalogue.", { code: "integrations_app_not_found" });
    return found;
  }

  /**
   * The options for the person's own rows (wishes, and their skills in this home: `user` and `workspace_user` tables).
   * A request's are its own, and so are a job's already scoped to the person. A home's job acting for a person reads and
   * writes the person's rows in that home, and only theirs, through a context for that person there.
   */
  function own(options) {
    if (resolveActorId(options?.context)) return passedOn(options);
    const person = accounts.personOf(options);
    if (!person) throw new Error("integrations: a person's own apps and skills need a signed-in person or a job acting for one.");
    if (String(resolveUserScopeValue(options?.context) ?? "") === String(person)) return passedOn(options);
    const home = resolveWorkspaceScopeValue(options?.context);
    if (!home) throw new Error("integrations: a person's own skills are theirs in a home: the job needs its home.");
    return {
      ...passedOn(options),
      context: systemContext("read and change a person's own wishes and skills in a home for a job acting for them")
        .forWorkspaceUser(String(home), String(person), { actorId: String(person) })
    };
  }

  /**
   * People's names by id, for who added each account.
   * @param {Array<string | number>} userIds
   * @param {object} options
   * @returns {Promise<Map<string, string>>}
   */
  async function namesOf(userIds, options) {
    const found = await profiles.listByIds(userIds, passedOn(options));
    return new Map(found.map((user) => [String(user.id), personName(user)]));
  }

  /**
   * The coming-soon apps people want (D-33), each with how many people want it, most wanted first, then by name; an app
   * nobody wants isn't listed. It counts everyone's wishes: whoever shows it decides who sees it.
   * @param {object} options
   * @returns {Promise<Array<{ id: string, name: string, people: number }>>}
   */
  async function comingSoonWanted(options) {
    const rows = await appInterest.aggregate(
      { measures: { people: { count: "*" } }, groupBy: ["pluginId"] },
      { ...passedOn(options), context: systemContext("count how many people want each coming-soon app") }
    );
    const people = new Map(rows.map((row) => [row.pluginId, Number(row.people)]));
    return catalogue
      .filter((entry) => entry.soon && people.get(entry.id))
      .map((entry) => ({ id: entry.id, name: entry.name, people: people.get(entry.id) }))
      .sort((left, right) => right.people - left.people || left.name.localeCompare(right.name));
  }

  /**
   * The catalogue with each plugin's place on the home's list (`installed`, and `canRemove`: whether the call's person
   * may take it off, mayRemoveApp) and the home's accounts (D-111). With `installed`, only the apps on the home's list:
   * what the composer's @ and the search palette offer (SP-2), not the whole catalogue, without the person's private
   * skills. The whole list carries them (Your apps and skills), unless `skills` is false: a change's answer (changed),
   * which the page takes only the apps from, neither reads nor carries them.
   * @param {object} options
   * @param {{ installed?: boolean, skills?: boolean }} [how]
   */
  async function list(options, { installed = false, skills = true } = {}) {
    const { marks, records } = await withHomeState(options, { installed, skills: skills && !installed });
    const entries = installed ? catalogue.filter((entry) => marks.has(entry.id)) : catalogue;
    return {
      plugins: entries.map((entry) => ({ ...entry, ...records.stateOf(entry) })),
      ...(skills && !installed ? { skills: records.skills() } : {})
    };
  }

  /** The list as a change in Connect apps answers it: the apps as they now stand, without the person's skills. */
  function changed(options) {
    return list(options, { skills: false });
  }

  /**
   * The home's reads list makes, and each app's state from them (`installed` skips the wishes; the skills are read only
   * with `skills`).
   * The reads don't depend on each other, so they start together, each on a connection of its own (D-15's pool); only
   * the names of who added each account wait for the accounts.
   */
  async function withHomeState(options, { installed, skills: withSkills }) {
    const mine = own(options);
    const [markRecords, [accountRows, names, listed], skillRecords, wishes, off] = await Promise.all([
      homePlugins.queryAll({ fields: ["pluginId", "userId"] }, passedOn(options)),
      // The apps' stored actions are the home's own accounts' (connectorActionLists), read once these are.
      accounts.reachable(options, { tokens: true }).then(async (rows) => [
        rows,
        ...await Promise.all([namesOf([...new Set(rows.map((row) => row.userId))], options), connectorActionLists(options, rows)])
      ]),
      // The person's skills and wishes, only for an answer that carries them.
      withSkills ? userSkills.queryAll({ sort: ["id"] }, mine) : null,
      installed ? [] : appInterest.queryAll({ fields: ["pluginId"] }, mine),
      actionsOff(options)
    ]);
    const marks = new Map(markRecords.map((record) => [record.pluginId, record]));
    const [shown, skills] = [await shownByApp(accountRows, connections, names, options, accounts), skillRecords?.map(toSkill) ?? null];
    const wanted = new Set(wishes.map((record) => record.pluginId));
    const stateOf = (entry) => {
      const actions = actionsOf(entry, listed);
      const appAccounts = accountRows.filter((row) => row.pluginId === entry.id);
      return {
        installed: marks.has(entry.id),
        canRemove: marks.has(entry.id) && mayRemoveApp(marks.get(entry.id), appAccounts, options),
        accounts: shown.get(entry.id) ?? [],
        // What the bot can do with the app, each with the person's switch.
        ...(actions ? { actions: actions.map((action) => ({ ...action, enabled: !off.get(entry.id)?.has(action.id) })) } : {}),
        ...(entry.soon ? { wanted: wanted.has(entry.id) } : {})
      };
    };
    return { marks, records: { stateOf, skills: () => skills } };
  }

  /**
   * The actions of the apps that host their own connection point (D-34), as each last listed them:
   * they come from the app, not from plugin.json, so none until someone has connected it. An app each person reaches at
   * their own address (D-265) lists the actions of the home's own workspaces, never another home's: `rows` are the
   * home's accounts when the caller has read them, else they're read here.
   * @param {object} options
   * @param {Array<{ pluginId: string, address?: string | null }> | null} [rows]
   */
  async function connectorActionLists(options, rows = null) {
    if (!catalogue.some((entry) => entry.mcp)) return new Map();
    const addressApps = catalogue.filter((entry) => entry.mcp?.address).map((entry) => entry.id);
    const own = rows ?? (addressApps.length ? await accounts.reachable(options, { filters: { pluginIds: addressApps } }) : []);
    return connections.storedConnectorActions(options, own.filter((row) => addressApps.includes(row.pluginId)));
  }

  /** An app's actions, from plugin.json or as the app listed them; null for an app with none. */
  function actionsOf(entry, listed) {
    const actions = entry.mcp ? listed.get(entry.id) : entry.actions;
    return actions?.length ? actions : null;
  }

  /** Puts the app on the home's list, once, as added by the call's person; a second add at the same moment finds the first. */
  function addToHome(entry, options) {
    const person = accounts.personOf(options);
    return homePlugins.createMany([{ pluginId: entry.id, userId: person ? String(person) : null }], {
      ...passedOn(options),
      onConflict: { keys: ["workspaceId", "pluginId"], action: "ignore" }
    });
  }

  /**
   * Whether the call's person may take the app off the home's list, with all its accounts (D-111): the home's owners and
   * admins, and the person who added it while every account of it in the home is one they added.
   * @param {{ userId?: string | null } | undefined} mark the app's home_plugins record
   * @param {Array<{ userId: string }>} appAccounts the home's accounts of the app
   */
  function mayRemoveApp(mark, appAccounts, options) {
    if (managesHome(options.context)) return true;
    const person = String(accounts.personOf(options) ?? "");
    return Boolean(person) && String(mark?.userId ?? "") === person && appAccounts.every((found) => found.userId === person);
  }

  /** An app whose API credentials are the whole home's (D-93) is its owners' and admins' to connect. */
  const homeAppForbidden = (entry) =>
    new IntegrationsError(403, `Only the home's owners and admins can connect ${entry.name}: its API credentials are the whole home's.`, {
      code: "integrations_home_app_forbidden",
      params: { app: entry.name }
    });

  /**
   * Adding a plugin puts it on the home's list, for anyone in the home. An app people sign in to gets its accounts from
   * the Add account step (addAccount, D-110), never an unnamed one of its own; an app whose API credentials are the
   * home's makes the home's one.
   */
  async function install(pluginId, options) {
    const entry = plugin(pluginId);
    // Not connectable yet: Add records that the person wants it (D-33).
    if (entry.soon) {
      await appInterest.createMany([{ pluginId: entry.id }], { ...own(options), onConflict: { keys: ["userId", "pluginId"], action: "ignore" } });
      return changed(options);
    }
    if (entry.credentials?.home) return installForHome(entry, options);
    await addToHome(entry, options);
    return changed(options);
  }

  /**
   * An app whose API credentials are the whole home's (D-93), such as an organisation's: only the home's owners and
   * admins add it, and adding it makes the home's account, which still needs its credentials, unless the home has one.
   */
  async function installForHome(entry, options) {
    if (!managesHome(options.context)) throw homeAppForbidden(entry);
    await retryLostInsertRace(options, () => homePlugins.withTransaction(passedOn(options), async (txOptions) => {
      await addToHome(entry, txOptions);
      const [account] = await accounts.reachable(txOptions, { filters: { pluginId: entry.id } });
      if (!account) await accounts.addAccount({ pluginId: entry.id, name: "" }, txOptions);
    }));
    return changed(options);
  }

  /**
   * Remove from this home (D-111): the app leaves the home's list with every account of it in the home, each sign-in
   * withdrawn first. Who may: mayRemoveApp, else 403 integrations_home_app_remove_forbidden.
   */
  async function uninstall(pluginId, options) {
    const entry = plugin(pluginId);
    const appAccounts = await accounts.reachable(options, { filters: { pluginId: entry.id }, tokens: true });
    const [mark] = await homePlugins.queryAll({ filters: { pluginId: entry.id }, fields: ["userId"] }, passedOn(options));
    if (!mayRemoveApp(mark, appAccounts, options)) {
      throw new IntegrationsError(403, `Only the home's owners and admins can remove ${entry.name} from the home while it has accounts someone else added.`, {
        code: "integrations_home_app_remove_forbidden",
        params: { app: entry.name }
      });
    }
    await connections.withdrawAll(appAccounts, options);
    await homePlugins.withTransaction(passedOn(options), async (txOptions) => {
      await accounts.deleteAccounts(appAccounts, txOptions);
      await homePlugins.deleteWhere({ pluginId: entry.id }, passedOn(txOptions));
    });
    return changed(options);
  }

  /**
   * The Add account step (D-110): an account of the home's, added by the call's person, with the label they give it
   * (e.g. "work"), or none, when the list shows it by its address once signed in; the app goes on the home's list too.
   * Anyone in the home adds one, except of an app whose API credentials are the home's: its owners and admins. That app
   * keeps one unlabelled account a home (D-94), so another needs a label. An app each person reaches at their own
   * address (D-265) takes it here, as they give it (`addressOf`).
   */
  async function addAccount(pluginId, label, options, { address: typed = "" } = {}) {
    const entry = plugin(pluginId);
    if (entry.credentials?.home && !managesHome(options.context)) throw homeAppForbidden(entry);
    const name = String(label || "").trim().slice(0, 80);
    const address = entry.mcp?.address ? addressOf(entry, typed) : null;
    const add = async (txOptions) => {
      if (!name && entry.credentials?.home) {
        const found = await accounts.reachable(txOptions, { filters: { pluginId: entry.id } });
        if (found.some((account) => !account.name)) {
          throw new IntegrationsError(400, "Give the account a label, such as work or family.", { code: "integrations_account_label_missing" });
        }
      }
      await addToHome(entry, txOptions);
      return accounts.addAccount({ pluginId: entry.id, name, ...(address ? { address } : {}) }, txOptions);
    };
    // The home's one unlabelled account (ix_plugin_accounts_home_app_unlabelled): of two added at once, the second finds
    // the first's and is asked for a label, as it would have been a moment later.
    const accountId = !name && entry.credentials?.home
      ? await retryLostInsertRace(options, () => homePlugins.withTransaction(passedOn(options), add))
      : await add(options);
    return { ...await changed(options), accountId };
  }

  /** Who may change the account is decided first: someone who may not is refused, never told what a label needs. */
  async function renameAccount(accountId, name, options) {
    const found = await accounts.manageableAccount(accountId, options);
    const clean = String(name || "").trim().slice(0, 80);
    if (!clean) throw new IntegrationsError(400, "Give the account a label, such as work or family.", { code: "integrations_account_name_missing" });
    await accounts.patchAccount(found, { name: clean }, options);
    return changed(options);
  }

  /**
   * Chooses an account's Request pace (D-96): how fast Mercbot sends its app requests, as a share of the app's own limit.
   * Who may change the account may choose it: the person who added it, and the home's owners and admins.
   * @param {string} accountId
   * @param {unknown} pace "gentle", "normal" or "fast"
   * @param {object} options
   */
  async function choosePace(accountId, pace, options) {
    const found = await accounts.manageableAccount(accountId, options);
    const chosen = String(pace ?? "");
    if (!Object.hasOwn(PACES, chosen)) {
      throw new IntegrationsError(400, "Choose Gentle, Normal or Fast.", { code: "integrations_account_pace_unknown" });
    }
    await accounts.patchAccount(found, { pace: chosen }, options);
    return changed(options);
  }

  /**
   * Removing an account (the bin on its line, D-110), connected or not, the only one or not: its sign-in is withdrawn at
   * the app and the hub, then it is deleted with its keys. The person who added it, or the home's owners and admins. The
   * app stays on the home's list.
   */
  async function removeAccount(accountId, options) {
    const found = await accounts.manageableAccount(accountId, options, { tokens: true });
    await connections.withdraw(found, options);
    await accounts.deleteAccount(found, options);
    return changed(options);
  }

  async function updateSkill(skillId, patch = {}, options) {
    const changes = {};
    if (patch.name !== undefined) {
      changes.name = String(patch.name).trim().slice(0, 80);
      if (!changes.name) throw new IntegrationsError(400, "A skill needs a name.", { code: "integrations_skill_name_missing" });
    }
    if (patch.description !== undefined) changes.description = String(patch.description).slice(0, 240);
    if (patch.instructions !== undefined) changes.instructions = String(patch.instructions).slice(0, 50000);
    const id = String(skillId ?? "");
    const mine = own(options);
    const record = !/^\d+$/u.test(id)
      ? null
      : Object.keys(changes).length
        ? await userSkills.patch(id, changes, { ...mine, missing: "skip" })
        : await userSkills.get(id, {}, { ...mine, missing: "skip" });
    if (!record) throw new IntegrationsError(404, SKILL_GONE, { code: "integrations_skill_not_found" });
    return { skill: toSkill(record) };
  }

  async function deleteSkill(skillId, options) {
    const id = String(skillId ?? "");
    const deleted = /^\d+$/u.test(id) ? await userSkills.delete(id, { ...own(options), missing: "skip" }) : null;
    if (deleted == null) throw new IntegrationsError(404, SKILL_GONE, { code: "integrations_skill_not_found" });
    return { deleted: id };
  }

  /** Bots save what they learn as private skills and read them when asked. */
  async function createSkill(input, options) {
    const record = await userSkills.create({
      name: String(input.name || "").trim().slice(0, 80) || "Taught task",
      description: String(input.description || "").slice(0, 240),
      instructions: String(input.instructions || "").slice(0, 50000)
    }, own(options));
    return toSkill(record);
  }

  async function skills(options) {
    return (await userSkills.queryAll({ sort: ["id"] }, own(options))).map(toSkill);
  }

  /** The person's skill of this name, in any case (the first made, should two share it), or null. */
  async function skillNamed(name, options) {
    const { records } = await userSkills.query({ filters: { nameIs: String(name) }, sort: ["id"], page: { size: 1 } }, own(options));
    return records[0] ? toSkill(records[0]) : null;
  }

  /**
   * The person's skills as a list of them shows them, `{ id, name, description }` in id order,
   * without their instructions (up to 50,000 characters each). `limit` keeps the first ones; `q`, the ones the "/"
   * picker's typed text finds (SKILL_FILTERS picked); `ids`, those skills alone (none for an empty list).
   * @param {object} options
   * @param {{ limit?: number, q?: string, ids?: string[] | null }} [params]
   */
  async function skillNames(options, { limit = 0, q = "", ids = null } = {}) {
    const typed = String(q || "").trim();
    const only = Array.isArray(ids) ? [...new Set(ids.map(String).filter((id) => /^[1-9]\d{0,17}$/u.test(id)))] : null;
    if (only && !only.length) return [];
    const filters = { ...(typed ? { picked: typed } : {}), ...(only ? { ids: only } : {}) };
    const params = { sort: ["id"], fields: ["name", "description"], ...(Object.keys(filters).length ? { filters } : {}) };
    const mine = own(options);
    const records = limit
      ? (await userSkills.query({ ...params, page: { size: limit } }, mine)).records
      : await userSkills.queryAll(params, mine);
    return records.map((record) => ({ id: String(record.id), name: record.name, description: record.description }));
  }

  /** The actions the home has turned off, by app (D-112: the home's, as its accounts are). */
  async function actionsOff(options) {
    const records = await pluginActionsOff.queryAll({ fields: ["pluginId", "actionId"] }, passedOn(options));
    const off = new Map();
    for (const record of records) off.set(record.pluginId, new Set([...(off.get(record.pluginId) || []), record.actionId]));
    return off;
  }

  /**
   * An action switched off or on for the whole home: its owners' and admins' to change, since it holds for everyone's
   * bots in every chat (403 otherwise).
   */
  async function switchAction(pluginId, actionId, enabled, options) {
    if (!managesHome(options.context)) {
      throw new IntegrationsError(403, "Only the home's owners and admins can switch an app's actions on or off.", { code: "integrations_actions_forbidden" });
    }
    const entry = plugin(pluginId);
    if (!actionsOf(entry, await connectorActionLists(options))?.some((action) => action.id === actionId)) {
      throw new IntegrationsError(404, "That app has no such action.", { code: "integrations_action_not_found" });
    }
    const home = passedOn(options);
    if (enabled) {
      await pluginActionsOff.deleteWhere({ pluginId: entry.id, actionId }, home);
    } else {
      await pluginActionsOff.createMany([{ pluginId: entry.id, actionId }], {
        ...home,
        onConflict: { keys: ["workspaceId", "pluginId", "actionId"], action: "ignore" }
      });
    }
    return changed(options);
  }

  /**
   * What the home's bots may use: for each tool, the apps it's switched off for, the tools
   * to leave out altogether because every connected app that offers them has them off, and the
   * switched-off actions in words for the bot.
   */
  async function toolSwitches(options) {
    const off = await actionsOff(options);
    const connected = new Set((await accounts.reachable(options, { filters: { status: "connected" } })).map((found) => found.pluginId));
    const skip = {};
    const offered = new Map();
    const turnedOff = [];
    for (const entry of catalogue) {
      for (const action of entry.actions || []) {
        if (off.get(entry.id)?.has(action.id)) {
          skip[action.id] = [...(skip[action.id] || []), entry.id];
          if (connected.has(entry.id)) turnedOff.push(`${action.name} (${entry.name})`);
        }
        if (connected.has(entry.id)) offered.set(action.id, [...(offered.get(action.id) || []), entry.id]);
      }
    }
    const removed = [...offered].filter(([id, apps]) => apps.every((app) => skip[id]?.includes(app))).map(([id]) => id);
    return { skip, removed, turnedOff, connected: [...connected] };
  }

  /**
   * Whether the call reaches a connected account of the app with all the access it asks for (else "more-access", D-42).
   * @param {string} pluginId
   * @param {object} options
   */
  async function hasConnected(pluginId, options) {
    const connected = await accounts.reachable(options, { filters: { pluginId, status: "connected" }, tokens: true });
    return (await Promise.all(connected.map((row) => connections.lacksAccess(row)))).some((lacks) => !lacks);
  }

  const keyed = keyedApps(catalogue);

  /**
   * The home's accounts, in id order: `{ id, pluginId, name, label, status, signInState, bridgeRef, pace, userId }`
   * (userId: who added it), without tokens, and for an app whose keys follow docs/mcp-keys.md `keyKind`, whose key it
   * holds: "user" (its person's own) or "home" (D-290). `filters` keeps only some, e.g. `{ status: "connected",
   * pluginIds: ["gmail", "outlook"] }`.
   * @param {object} options
   * @param {{ status?: string, pluginIds?: string[] }} [filters]
   */
  async function reachableAccounts(options, filters = {}) {
    const wanted = filters.pluginIds || (filters.pluginId ? [filters.pluginId] : null);
    const tokens = wanted ? wanted.some((id) => keyed.has(id)) : keyed.size > 0;
    const found = await accounts.reachable(options, { filters, tokens });
    return tokens ? Promise.all(found.map((account) => withKeyKind(account, connections.keyKindOf))) : found;
  }

  /**
   * One account as Connect apps shows it, `{ account }`, for the screen waiting for its sign-in;
   * 404 integrations_account_not_found.
   */
  async function accountStatus(accountId, options) {
    const found = await accounts.reachableAccount(accountId, options, { tokens: true });
    return { account: await toAccount(found, connections, await namesOf([found.userId], options), options, accounts) };
  }

  /** One account the call may use; 404 integrations_account_not_found. */
  function reachableAccount(accountId, options) {
    return accounts.reachableAccount(accountId, options);
  }

  /** One account the call may change; 403 integrations_account_manage_forbidden unless they added it or manage the home. */
  function manageableAccount(accountId, options) {
    return accounts.manageableAccount(accountId, options);
  }

  /**
   * An app that hosts its own connection point (D-34), as a bot uses it through one of the call's
   * connected accounts: its actions as the app lists them, less the ones the person switched off in
   * Connect apps, which are named in `off`.
   * @returns {Promise<{ tools: object[], off: string[] }>}
   */
  async function connectorActions(accountId, options) {
    const found = await accounts.reachableAccount(accountId, options);
    const switchedOff = (await actionsOff(options)).get(found.pluginId) || new Set();
    // An app's actions for another kind of client (plugin.json "mcp": { "hidden" }) aren't a bot's: Vibe64's
    // wait_for_events is for a client that can't hear its stream, which Mercbot holds (D-265).
    const hidden = new Set(plugin(found.pluginId).mcp?.hidden || []);
    const tools = (await connections.connectorAccounts.tools(found.id, options)).filter((tool) => !hidden.has(tool.name));
    return {
      tools: tools.filter((tool) => !switchedOff.has(tool.name)),
      off: tools.filter((tool) => switchedOff.has(tool.name)).map((tool) => tool.title || tool.name)
    };
  }

  /**
   * Runs one of an app's actions through one of the call's accounts, unless the person switched it
   * off: what the app answered, as text, and whether it was an error the app reported. An app that asks the person
   * things on its own pages (D-265) may answer `waiting`, with the `links` that `onLink` showed them; one that takes
   * secrets only there ("mcp": { "secrets": "own-pages" }) is never sent an input named as a secret.
   * @param {{ onLink?: (link: { url: string, message: string }) => Promise<boolean> }} [handlers]
   * @returns {Promise<{ text: string, isError: boolean, waiting?: boolean, links?: Array<{ url: string, message: string }> }>}
   */
  async function useConnector(accountId, name, input, options, { onLink } = {}) {
    const found = await accounts.reachableAccount(accountId, options);
    const entry = plugin(found.pluginId);
    const secret = entry.mcp?.secrets === "own-pages" ? secretInput(input) : "";
    if (secret) {
      throw new IntegrationsError(400, `Mercbot never sends ${entry.name} a secret (${secret}): ${entry.name} asks the person for it on its own page, where they type it. Use ${entry.name}'s request for it instead.`, {
        code: "integrations_connector_secret_input",
        params: { app: entry.name, input: secret }
      });
    }
    if ((await actionsOff(options)).get(entry.id)?.has(name)) {
      // Named as its switch on the app's page shows it, so the bot's words match what the person finds there.
      const shown = actionsOf(entry, await connectorActionLists(options))?.find((action) => action.id === name)?.name || name;
      throw new IntegrationsError(403, `The action "${shown}" of ${entry.name} is switched off for this home in Connect accounts, so it wasn't run. An owner or admin of the home can switch it on there.`, {
        code: "integrations_connector_action_off",
        params: { app: entry.name, action: shown }
      });
    }
    const kept = entry.mcp?.stream ? await keptWatches(found, entry, name, input, options) : null;
    if (kept) return kept;
    const result = await connections.connectorAccounts.call(found.id, name, input, options, { onLink });
    return {
      text: resultText(result),
      isError: Boolean(result?.isError),
      ...(result?.waiting ? { waiting: true } : {}),
      ...(result?.links?.length ? { links: result.links.map(({ url, message }) => ({ url, message })) } : {})
    };
  }

  /**
   * An app's watch actions, for an app that tells of events on a stream (D-265): its watches live on the connection that
   * made them, which is the stream one server holds, so Mercbot keeps them (connectorWatches.js) and that server asks
   * the app for them. Watching, ending one by its id and listing them answer here; null for any other action.
   */
  async function keptWatches(found, entry, name, input, options) {
    const { watch, unwatch, list: listing } = entry.mcp.stream;
    if (![watch, unwatch, listing].includes(name)) return null;
    if (found.status !== "connected") {
      throw new IntegrationsError(409, `${entry.name} isn't connected. Connect it in Connect accounts.`, {
        code: "integrations_account_signed_out",
        params: { account: found.name, provider: entry.name }
      });
    }
    // Watches run with the account's key, so a turn that may not use it (another person's own) keeps none on it.
    await connections.connectorAccounts.mayUse(found.id, options);
    if (name === watch) {
      const made = await watches.add(found, input, options);
      const told = "Mercbot tells the person in their chat with it when it happens.";
      return { text: JSON.stringify({ watch: { watchId: made.id, ...made.input }, told }), isError: false };
    }
    if (name === unwatch) return { text: JSON.stringify({ ok: await watches.remove(found, input?.watchId, options) }), isError: false };
    const listed = (await watches.list(found, options)).map((kept) => ({ watchId: kept.id, ...kept.input }));
    return { text: JSON.stringify({ watches: listed }), isError: false };
  }

  return Object.freeze({
    app,
    appName,
    appNamed,
    hasConnected,
    switchAction,
    toolSwitches,
    list,
    changed,
    comingSoonWanted,
    install,
    uninstall,
    addAccount,
    renameAccount,
    choosePace,
    removeAccount,
    updateSkill,
    deleteSkill,
    createSkill,
    skills,
    skillNames,
    skillNamed,
    reachableAccounts,
    accountStatus,
    reachableAccount,
    manageableAccount,
    accountsThere: accounts.stillThere,
    // For whoever runs the copy: every account a person added, in every home, and disconnecting any by its id.
    acrossHomes: Object.freeze({
      accountsOf: accounts.addedBy,
      disconnect: connections.disconnectAnywhere
    }),
    namesOf,
    connectors: Object.freeze({
      // The apps that host their own connection point (D-34), from the catalogue.
      apps: () => catalogue.filter((entry) => entry.mcp),
      actions: connectorActions,
      use: useConnector,
      // The event streams one server holds for each account of an app that tells of events (D-265).
      streams
    }),
    connections
  });
}
