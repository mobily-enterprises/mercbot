import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { addMember, ownerMember } from "../support/homeMembers.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// Who acted, as scripts see them (D-140): a rule on saving gets the actor's id and role in the home, so an expense app
// can refuse a claimant approving their own claim and a member approving anyone's; a button's script asks
// `people.me()` for the person pressing it. Never anything the browser sends.

const APPROVAL = `async function main(input) {
  const approving = input.record.approved && !(input.previous && input.previous.approved);
  if (!approving) return {};
  if (input.record.claimant === input.actor.id) return { refuse: "You can't approve your own claim." };
  if (!["owner", "admin"].includes(input.actor.role)) return { refuse: "Only owners and admins approve claims." };
  return {};
}`;

// The rule's refusals, as the gate answers them.
const OWN_CLAIM = { message: "You can't approve your own claim." };
const MANAGERS_ONLY = { message: "Only owners and admins approve claims." };

test("scripts know who acted, from the home, never from the browser", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-who" });
  const { userId, workspace } = home;
  await ownerMember(home);
  const kim = await addMember(home, cleanup, "Kim", "member");
  const lee = await addMember(home, cleanup, "Lee", "admin");
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, {
    context,
    rules: () => scripts
  });
  // How often the home is asked for someone's role.
  let rolesAsked = 0;
  const countedRoleOf = (...args) => {
    rolesAsked += 1;
    return roleOf(...args);
  };
  scripts = createScripts({ roleOf: countedRoleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), homeBots: async () => [] });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: userId, name: "Pat" };
  const asPerson = (id, name, role) => ({
    options: home.memberOptions(id, workspace, { role, permissions: [] }),
    actor: { type: "person", id, name },
    via: { kind: "data" }
  });
  const claims = await registry.createTable(owner, {
    key: "claims",
    fields: [{ key: "title", type: "text", required: true }, { key: "claimant", type: "person" }, { key: "approved", type: "yesno" }]
  }, home.options);
  await apps.createApp(owner, { name: "Claims" }, home.options);
  const saved = await scripts.save(owner, "claims", {
    key: "approvals", kind: "rule", summary: "Only an owner or admin, never the claimant, approves", settings: { table: "claims", on: ["update"] }, code: APPROVAL,
    tests: [{ name: "own", input: { action: "update", record: { claimant: "7", approved: true }, previous: { approved: false }, actor: { id: "7", role: "admin" } }, expect: { refuse: "You can't approve your own claim." } }]
  }, home.options);
  assert.deepEqual(saved.errors, []);
  // A saved script is the draft's until it's published (D-139).
  await apps.publish(owner, "claims", {}, home.options);

  const lees = await gate.create(asPerson(lee, "Lee", "admin"), "claims", { title: "Taxi", claimant: lee });
  const kims = await gate.create(asPerson(kim, "Kim", "member"), "claims", { title: "Lunch", claimant: kim });
  const approvedField = claims.fields.find((field) => field.key === "approved").id;
  /** Whether each claim is approved, as stored. */
  const approvedOf = async (...ids) => Promise.all(ids.map(async (id) => (await gate.get(home.ctx(owner), "claims", id))[approvedField] ?? null));
  await context.test("a rule on saving gets the actor's id and role in the home", async () => {
    await assert.rejects(gate.update(asPerson(lee, "Lee", "admin"), "claims", lees.id, { approved: true }), OWN_CLAIM);
    await assert.rejects(gate.update(asPerson(kim, "Kim", "member"), "claims", lees.id, { approved: true }), MANAGERS_ONLY);
    await gate.update(asPerson(lee, "Lee", "admin"), "claims", kims.id, { approved: true });
    assert.deepEqual(await approvedOf(lees.id, kims.id), [null, true], "only an admin's approval of another's claim is saved");
  });
  // A role read from the home, not the request: a job or a bot's save carries no membership.
  await context.test("a job's save gets the actor's role from the home, though it carries no membership", async () => {
    const kimsSecond = await gate.create(asPerson(kim, "Kim", "member"), "claims", { title: "Train", claimant: kim });
    const asJob = (id, name) => ({ options: home.job, actor: { type: "person", id, name }, via: { kind: "data" } });
    await assert.rejects(gate.update(asJob(kim, "Kim"), "claims", lees.id, { approved: true }), MANAGERS_ONLY);
    await gate.update(asJob(lee, "Lee"), "claims", kimsSecond.id, { approved: true });
    assert.deepEqual(await approvedOf(lees.id, kimsSecond.id), [null, true]);
  });

  await context.test("a button's script asks people.me() for the person pressing it", async () => {
    assert.deepEqual((await scripts.save(owner, "claims", {
      key: "whoami", kind: "action", summary: "Says who pressed",
      code: "async function main() { const me = await people.me(); return { notify: me.name + ' (' + me.role + ')' } }",
      tests: [{ name: "t", input: {}, me: { id: "1", name: "Ann", role: "member" }, expect: { notify: "Ann (member)" } }]
    }, home.options)).errors, []);
    await apps.publish(owner, "claims", {}, home.options);
    const appId = (await apps.find("claims", home.options)).id;
    // Kim presses it, signed in: her name is her session's, her role the home's.
    const kimPressing = home.memberOptions(kim, workspace, { role: "member", permissions: [] });
    kimPressing.context.actor.displayName = "Kim";
    const pressed = await scripts.runNamed("action", appId, "whoami", {}, { kind: "button" }, null, kimPressing);
    assert.equal(pressed.notify, "Kim (member)");
  });

  // A script asking people.me() for each record it looks at (the person never changes within a run) costs one read.
  await context.test("a run asks the home for its person's role once, however often it calls people.me()", async () => {
    assert.deepEqual((await scripts.save(owner, "claims", {
      key: "whoami_often", kind: "action", summary: "Asks who pressed, three times",
      code: "async function main() { const names = []; for (let i = 0; i < 3; i++) { const me = await people.me(); names.push(me.name + ' (' + me.role + ')') } return { notify: names.join(', ') } }",
      tests: [{ name: "t", input: {}, me: { id: "1", name: "Ann", role: "member" }, expect: { notify: "Ann (member), Ann (member), Ann (member)" } }]
    }, home.options)).errors, []);
    await apps.publish(owner, "claims", {}, home.options);
    const appId = (await apps.find("claims", home.options)).id;
    // A bot's call for Kim (its app_call): her id, with no membership of the request's, so her role is the home's.
    const forKim = home.memberOptions(kim, workspace, { role: "member", permissions: [] });
    forKim.context.actor.displayName = "Kim";
    forKim.context.membership = null;
    const before = rolesAsked;
    const pressed = await scripts.runNamed("action", appId, "whoami_often", {}, { kind: "button" }, null, forKim);
    assert.equal(pressed.notify, "Kim (member), Kim (member), Kim (member)");
    assert.equal(rolesAsked - before, 1, "one read of the home for the run's person");
  });
});
