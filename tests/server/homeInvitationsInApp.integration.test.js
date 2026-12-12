import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test, { after, before } from "node:test";
import { createServer } from "../../server.js";
import { browser } from "../support/browser.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// Invitations shown inside the app: what Mercbot builds on from JSKIT's workspaces-core (0.2.102, catalog 0.2.177) when
// a copy that serves many people turns invitations on (config/public.js: `workspaceInvitations: { enabled: true }` in its
// config/extensions.js) and starts without the single-user gate (`gate: false`, seam S1). A home's owner invites an
// existing account by its address; that account, once it confirmed the address, finds the invitation in its bootstrap
// and its pending list, and accepts or refuses it there (POST /api/workspace/invitations/redeem), or by the invitation's
// link, whose page resolves the link's token and redeems it the same way. Mercbot's own configuration serves none of it.
//
// The copy's configuration is read as its server reads it as it starts, from the folder it starts in: a folder of the
// test's own holding Mercbot (each entry linked) with that copy's config/ (Mercbot's, and its own extensions.js). The
// server reads its database as it starts, so this file runs on its own copy of TEST_DB_NAME (npm test).
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");

const appRoot = path.resolve(import.meta.dirname, "../..");
const runtimeEnv = Object.freeze(testServerEnv({
  AUTH_LOCAL_SESSION_SECRET: "home-invitations-test-only-session-secret",
  // A new account confirms its address by its link, as JSKIT lists and answers invitations only for a confirmed one.
  AUTH_LOCAL_EMAIL_CONFIRMATION: "true",
  DB_CLIENT: "pg",
  HOST: "127.0.0.1",
  NODE_ENV: "test",
  APP_ENV: "test",
  PORT: "0",
  SERVER_SURFACE: "all"
}));
const PASSWORD = "Home-invitations-test-password-2026!";

const cleanup = cleanupStack({ after });
let knex;
/** The copy serving many people, with invitations on. */
let app;
/** The home's owner, who invites; the invited account; another account. */
let owner;
let invited;
let other;

/** Mercbot as a copy with `extensions` as its config/extensions.js: a folder of the test's own to start a server in. */
async function copyWith(extensions) {
  const root = await tempFolder(cleanup, "mercbot-home-invitations-");
  for (const entry of await readdir(appRoot)) {
    if (entry !== "config") await symlink(path.join(appRoot, entry), path.join(root, entry));
  }
  await mkdir(path.join(root, "config"));
  for (const name of await readdir(path.join(appRoot, "config"))) {
    await copyFile(path.join(appRoot, "config", name), path.join(root, "config", name));
  }
  await writeFile(path.join(root, "config/extensions.js"), `export default ${JSON.stringify(extensions)};\n`);
  return root;
}

/** The server started in `root`, as `npm start` there starts it (it reads its configuration from where it starts). */
async function serverIn(root, settings) {
  const started = process.cwd();
  process.chdir(root);
  try {
    return await createServer({ runtimeEnv, ...settings });
  } finally {
    process.chdir(started);
  }
}

/** A person who signs up on `server` with a password and confirms their address by its link, signed in: their requests, email and id. */
async function signUp(server, name) {
  const request = browser(server);
  assert.equal((await request("GET", "/api/session")).status, 200);
  const email = `${name}-${randomUUID()}@example.test`;
  const registered = await request("POST", "/api/register", { json: { email, password: PASSWORD } });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  // The link the confirmation email carries: with no sender installed, a test copy answers it to the registration.
  const token = new URL(registered.body.confirmationUrl).searchParams.get("confirmation_token");
  const confirmed = await request("POST", "/api/register/confirm", { json: { token, password: PASSWORD } });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  const { id } = await knex("users").where({ email }).first("id");
  return { request, email, id: String(id) };
}

/** A JSON:API body of `type` with `attributes`, as JSKIT's clients send one. */
const jsonApi = (type, attributes) => ({
  json: { data: { type, attributes } },
  headers: { "content-type": "application/vnd.api+json" }
});

/** A home the owner makes for the test: its id, slug and name. */
async function newHome(name) {
  const made = await owner.request("POST", "/api/workspaces", jsonApi("workspaces", { name }));
  assert.equal(made.status, 200, JSON.stringify(made.body));
  return { id: String(made.body.data.id), slug: made.body.data.attributes.slug, name };
}

/**
 * The owner invites `email` into `home` as `roleSid`, by the members page's route: the invitation and its link's token.
 * One the test leaves pending is withdrawn when it ends (`context`), so the next test's lists start empty.
 */
async function invite(context, home, email, roleSid = "admin") {
  const sent = await owner.request("POST", `/api/w/${home.slug}/invites`, jsonApi("workspace-invite-creations", { email, roleSid }));
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const { createdInviteId, inviteTokenPreview, invites } = sent.body.data.attributes;
  const made = invites.find((entry) => entry.id === createdInviteId);
  context.after(() => owner.request("DELETE", `/api/w/${home.slug}/invites/${createdInviteId}`));
  return { id: createdInviteId, linkToken: inviteTokenPreview, expiresAt: made.expiresAt, roleSid };
}

/** The invitation as the invited account's app lists it. */
function listed(home, invitation) {
  return {
    id: invitation.id,
    workspaceId: home.id,
    workspaceSlug: home.slug,
    workspaceName: home.name,
    workspaceAvatarUrl: "",
    roleSid: invitation.roleSid,
    roleLabel: invitation.roleSid === "admin" ? "Admin" : "Member",
    status: "pending",
    expiresAt: invitation.expiresAt,
    token: `inviteh_${createHash("sha256").update(invitation.linkToken).digest("hex")}`
  };
}

/** The pending invitations `person` reads: from the bootstrap and from the pending list, which must agree. */
async function pendingOf(person) {
  const bootstrap = await person.request("GET", "/api/bootstrap");
  assert.equal(bootstrap.status, 200, JSON.stringify(bootstrap.body));
  const pending = await person.request("GET", "/api/workspace/invitations/pending");
  assert.equal(pending.status, 200, JSON.stringify(pending.body));
  assert.deepEqual(pending.body.data.attributes.pendingInvites, bootstrap.body.pendingInvites, "the pending list is the bootstrap's");
  return bootstrap.body.pendingInvites;
}

/** `person` decides the invitation `token` names, as the app's accept and refuse buttons do: status and body. */
const redeem = (person, token, decision) =>
  person.request("POST", "/api/workspace/invitations/redeem", jsonApi("workspace-invitation-decisions", { token, decision }));

/** The memberships of `home`: user id and role, by user id. */
async function membersOf(home) {
  const rows = await knex("workspace_memberships").where({ workspace_id: home.id }).orderBy("user_id").select("user_id", "role_sid", "status");
  return rows.map((row) => ({ userId: String(row.user_id), roleSid: row.role_sid, status: row.status }));
}

/** The homes `person`'s home list shows, by slug, with their role in each. */
async function homesOf(person) {
  const homes = await person.request("GET", "/api/workspaces");
  assert.equal(homes.status, 200, JSON.stringify(homes.body));
  return Object.fromEntries(homes.body.data.map(({ attributes }) => [attributes.slug, attributes.roleSid]));
}

/** The invitation's row: its status. */
const statusOf = async (invitation) => (await knex("workspace_invites").where({ id: invitation.id }).first("status")).status;

/** Whether `person`'s profile (users-core's `users` row) reads their address as confirmed. */
const profileConfirmed = async (person) => (await knex("users").where({ id: person.id }).first("email_verified")).email_verified;

/**
 * `person`'s account as one whose address was never confirmed: one registered while a copy kept confirmation off
 * (AUTH_LOCAL_EMAIL_CONFIRMATION=false), which local sign-in creates without `email_verified_at`.
 */
const neverConfirmed = (person) => knex("auth_local_users").where({ email: person.email }).update({ email_verified_at: null });

/** The owner's own membership of a home they made. */
const ownerMembership = () => ({ userId: owner.id, roleSid: "owner", status: "active" });

/** A JSON:API refusal: its status, and its body's one error. */
const refusal = (status, code, title, meta) => [status, { errors: [{ code, ...(meta ? { meta } : {}), status: String(status), title }] }];

/** What JSKIT answers a refused redeem. */
const REFUSALS = {
  notFound: refusal(404, "workspaces.invite.invitationNotFoundOrHandled", "Invitation not found or already handled."),
  otherAccount: refusal(403, "workspaces.invite.emailMismatchUser", "Invitation email does not match authenticated user."),
  // JSKIT 0.2.179: the account holding the invited address, unconfirmed, is told to confirm it first.
  unconfirmed: refusal(403, "workspaces.invite.addressUnconfirmed",
    "Confirm your email address to accept this invitation: your account settings' Security section sends you a confirmation link."),
  expired: refusal(409, "workspaces.invite.expired", "Invitation has expired."),
  // The try that finds it past its expiry marks it expired, and says that much was kept.
  expiring: refusal(409, "workspaces.invite.expired", "Invitation has expired.", { transactionOutcome: "committed" })
};

/** `person`'s redeem of `token` with `decision`, as its status and body. */
const refusalOf = async (person, token, decision) => {
  const answer = await redeem(person, token, decision);
  return [answer.status, answer.body];
};

/** What the invitation's link page reads of `linkToken` for whoever is signed in on `person`: the record, with its id. */
async function linkPageOf(person, linkToken) {
  const resolved = await person.request("GET", `/api/workspace/invitations/resolve?filter%5Btoken%5D=${encodeURIComponent(linkToken)}`);
  assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  return { id: resolved.body.data.id, ...resolved.body.data.attributes };
}

/** The owner withdraws the invitation from the home's members page. */
async function withdraw(home, invitation) {
  const withdrawn = await owner.request("DELETE", `/api/w/${home.slug}/invites/${invitation.id}`);
  assert.equal(withdrawn.status, 200, JSON.stringify(withdrawn.body));
}

before(async () => {
  knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  app = await serverIn(await copyWith({ workspaceInvitations: { enabled: true } }), { gate: false });
  cleanup.after(() => app.close());
  owner = await signUp(app, "owner");
  invited = await signUp(app, "invited");
  other = await signUp(app, "other");
});

test("an invitation to an existing account is listed in its bootstrap and pending list, and nobody else's", async (context) => {
  const home = await newHome("Harbour House");
  const invitation = await invite(context, home, invited.email);
  assert.deepEqual(await pendingOf(invited), [listed(home, invitation)]);
  assert.deepEqual(await pendingOf(other), []);
  assert.deepEqual(await pendingOf(owner), []);
});

test("accepting in the app makes the person a member with the invited role, and the invitation leaves the list", async (context) => {
  const home = await newHome("Accepting House");
  const invitation = await invite(context, home, invited.email, "admin");
  const accepted = await redeem(invited, listed(home, invitation).token, "accept");
  assert.deepEqual([accepted.status, accepted.body.data?.attributes], [200, { decision: "accepted" }], JSON.stringify(accepted.body));
  assert.deepEqual(await membersOf(home), [ownerMembership(), { userId: invited.id, roleSid: "admin", status: "active" }]);
  assert.equal((await homesOf(invited))[home.slug], "admin");
  assert.deepEqual(await pendingOf(invited), []);
});

test("refusing in the app adds no membership, and the invitation leaves the list", async (context) => {
  const home = await newHome("Refusing House");
  const invitation = await invite(context, home, invited.email);
  const refused = await redeem(invited, listed(home, invitation).token, "refuse");
  assert.deepEqual([refused.status, refused.body.data?.attributes], [200, { decision: "refused" }], JSON.stringify(refused.body));
  assert.deepEqual(await membersOf(home), [ownerMembership()]);
  assert.equal(Object.hasOwn(await homesOf(invited), home.slug), false);
  assert.deepEqual(await pendingOf(invited), []);
});

test("refusing records the invitation as declined, and its link page says declined", async (context) => {
  const home = await newHome("Declining House");
  const invitation = await invite(context, home, invited.email);
  const refused = await redeem(invited, listed(home, invitation).token, "refuse");
  assert.equal(refused.status, 200, JSON.stringify(refused.body));
  assert.equal(await statusOf(invitation), "declined");
  assert.equal((await linkPageOf(invited, invitation.linkToken)).status, "declined");
});

test("an account that never confirmed its address isn't listed its invitation, and answering it is refused until it confirms the address", async (context) => {
  const home = await newHome("Unconfirmed House");
  const unconfirmed = await signUp(app, "unconfirmed");
  await neverConfirmed(unconfirmed);
  const invitation = await invite(context, home, unconfirmed.email);
  const { token } = listed(home, invitation);
  assert.deepEqual(await pendingOf(unconfirmed), []);
  assert.deepEqual(await refusalOf(unconfirmed, token, "accept"), REFUSALS.unconfirmed);
  assert.deepEqual(await refusalOf(unconfirmed, invitation.linkToken, "accept"), REFUSALS.unconfirmed, "by the link's token too");
  assert.deepEqual(await refusalOf(unconfirmed, token, "refuse"), REFUSALS.unconfirmed);
  assert.deepEqual(await refusalOf(other, token, "accept"), REFUSALS.otherAccount, "another account still learns nothing more");
  assert.deepEqual(await membersOf(home), [ownerMembership()]);
  assert.equal(await statusOf(invitation), "pending");
});

test("a confirmed account whose profile predates JSKIT's confirmation column sees its invitation on its next request, and accepts it", async (context) => {
  const home = await newHome("Earlier Profile House");
  const earlier = await signUp(app, "earlier");
  // As the migration users_core_profile_email_verified leaves every profile made before it.
  await knex("users").where({ id: earlier.id }).update({ email_verified: false });
  const invitation = await invite(context, home, earlier.email, "admin");
  assert.equal(await profileConfirmed(earlier), false, "the invitation made changes nothing of the profile");
  assert.deepEqual(await pendingOf(earlier), [listed(home, invitation)]);
  assert.equal(await profileConfirmed(earlier), true, "the person's own request brought the profile in step");
  const accepted = await redeem(earlier, listed(home, invitation).token, "accept");
  assert.deepEqual([accepted.status, accepted.body.data?.attributes], [200, { decision: "accepted" }], JSON.stringify(accepted.body));
  assert.deepEqual(await membersOf(home), [ownerMembership(), { userId: earlier.id, roleSid: "admin", status: "active" }]);
});

test("another account can neither accept nor refuse someone's invitation, and it stays theirs, pending", async (context) => {
  const home = await newHome("Other Account House");
  const invitation = await invite(context, home, invited.email);
  const { token } = listed(home, invitation);
  assert.deepEqual(await refusalOf(other, token, "accept"), REFUSALS.otherAccount);
  assert.deepEqual(await refusalOf(other, invitation.linkToken, "accept"), REFUSALS.otherAccount, "by the link's token too");
  assert.deepEqual(await refusalOf(other, token, "refuse"), REFUSALS.otherAccount);
  assert.deepEqual(await membersOf(home), [ownerMembership()]);
  assert.equal(Object.hasOwn(await homesOf(other), home.slug), false);
  assert.equal(await statusOf(invitation), "pending");
  assert.deepEqual(await pendingOf(invited), [listed(home, invitation)]);
});

test("a made-up token is refused as not found, and nobody's invitation changes", async (context) => {
  const home = await newHome("Made Up House");
  const invitation = await invite(context, home, invited.email);
  for (const token of ["not-an-invitation", `inviteh_${"0".repeat(64)}`]) {
    for (const decision of ["accept", "refuse"]) {
      assert.deepEqual(await refusalOf(invited, token, decision), REFUSALS.notFound, `${decision} ${token}`);
    }
  }
  assert.deepEqual(await membersOf(home), [ownerMembership()]);
  assert.equal(await statusOf(invitation), "pending");
  assert.deepEqual(await pendingOf(invited), [listed(home, invitation)]);
});

test("an invitation already accepted is refused as handled, and the membership stays as it was", async (context) => {
  const home = await newHome("Accepted Twice House");
  const invitation = await invite(context, home, invited.email, "admin");
  const { token } = listed(home, invitation);
  assert.equal((await redeem(invited, token, "accept")).status, 200);
  assert.deepEqual(await refusalOf(invited, token, "accept"), REFUSALS.notFound);
  assert.deepEqual(await refusalOf(invited, token, "refuse"), REFUSALS.notFound);
  assert.deepEqual(await membersOf(home), [ownerMembership(), { userId: invited.id, roleSid: "admin", status: "active" }]);
  assert.equal(await statusOf(invitation), "accepted");
  assert.deepEqual(await pendingOf(invited), []);
});

test("an invitation the owner withdrew leaves the list, and accepting it is refused as handled", async (context) => {
  const home = await newHome("Withdrawn House");
  const invitation = await invite(context, home, invited.email);
  await withdraw(home, invitation);
  assert.deepEqual(await pendingOf(invited), []);
  assert.deepEqual(await refusalOf(invited, listed(home, invitation).token, "accept"), REFUSALS.notFound);
  assert.deepEqual(await refusalOf(invited, invitation.linkToken, "accept"), REFUSALS.notFound, "by the link's token too");
  assert.deepEqual(await membersOf(home), [ownerMembership()]);
  assert.equal(Object.hasOwn(await homesOf(invited), home.slug), false);
});

test("an invitation past its expiry is refused as expired, adds no membership, and is then expired for good", async (context) => {
  const home = await newHome("Expired House");
  const invitation = await invite(context, home, invited.email);
  await knex("workspace_invites").where({ id: invitation.id }).update({ expires_at: new Date(Date.parse(invitation.expiresAt) - 8 * 24 * 60 * 60 * 1000) });
  const { token } = listed(home, invitation);
  assert.deepEqual(await refusalOf(invited, token, "accept"), REFUSALS.expiring);
  assert.equal(await statusOf(invitation), "expired");
  assert.deepEqual(await refusalOf(invited, token, "accept"), REFUSALS.expired, "a second try");
  assert.deepEqual(await refusalOf(invited, token, "refuse"), REFUSALS.expired);
  assert.deepEqual(await membersOf(home), [ownerMembership()]);
  assert.equal(Object.hasOwn(await homesOf(invited), home.slug), false);
  assert.deepEqual(await pendingOf(invited), []);
});

test("an invitation past its expiry is no longer listed, before anyone tries it", async (context) => {
  const home = await newHome("Lapsed House");
  const invitation = await invite(context, home, invited.email);
  assert.deepEqual(await pendingOf(invited), [listed(home, invitation)]);
  await knex("workspace_invites").where({ id: invitation.id }).update({ expires_at: new Date(Date.parse(invitation.expiresAt) - 8 * 24 * 60 * 60 * 1000) });
  assert.deepEqual(await pendingOf(invited), []);
  assert.equal(await statusOf(invitation), "pending", "nobody tried it");
});

test("accepted by its link first, the invitation is gone from the app's list, and accepting it there is refused", async (context) => {
  const home = await newHome("Link First House");
  const invitation = await invite(context, home, invited.email, "admin");
  // The link's page: it reads the invitation the link names, then accepts it for whoever is signed in.
  const local = invited.email.split("@")[0];
  assert.deepEqual(await linkPageOf(invited, invitation.linkToken), {
    id: invitation.id,
    token: invitation.linkToken,
    status: "pending",
    email: invited.email,
    maskedEmail: `${local.slice(0, 2)}${"*".repeat(local.length - 2)}@example.test`,
    roleSid: "admin",
    roleLabel: "Admin",
    expiresAt: invitation.expiresAt,
    requiresSameEmail: true,
    workspace: { id: home.id, slug: home.slug, name: home.name, avatarUrl: "" }
  });
  const accepted = await redeem(invited, invitation.linkToken, "accept");
  assert.deepEqual([accepted.status, accepted.body.data?.attributes], [200, { decision: "accepted" }], JSON.stringify(accepted.body));
  assert.deepEqual(await pendingOf(invited), []);
  assert.deepEqual(await refusalOf(invited, listed(home, invitation).token, "accept"), REFUSALS.notFound);
  assert.deepEqual(await membersOf(home), [ownerMembership(), { userId: invited.id, roleSid: "admin", status: "active" }]);
});

test("accepted in the app first, the invitation's link page says accepted, and accepting it there is refused", async (context) => {
  const home = await newHome("App First House");
  const invitation = await invite(context, home, invited.email, "admin");
  assert.equal((await redeem(invited, listed(home, invitation).token, "accept")).status, 200);
  assert.equal((await linkPageOf(invited, invitation.linkToken)).status, "accepted");
  assert.deepEqual(await refusalOf(invited, invitation.linkToken, "accept"), REFUSALS.notFound);
  assert.deepEqual(await membersOf(home), [ownerMembership(), { userId: invited.id, roleSid: "admin", status: "active" }]);
});

test("with Mercbot's own configuration, invitations are off: the bootstrap lists none and no invitation route is served", async (context) => {
  const own = await serverIn(appRoot, { gate: false });
  context.after(() => own.close());
  const person = await signUp(own, "own");
  const made = await person.request("POST", "/api/workspaces", jsonApi("workspaces", { name: "Own home" }));
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const { id: homeId, attributes: { slug } } = made.body.data;
  // An invitation for them made while a copy had them on: still not shown.
  await knex("workspace_invites").insert({
    workspace_id: homeId,
    email: person.email,
    role_sid: "member",
    status: "pending",
    token_hash: createHash("sha256").update("own-copy-invitation").digest("hex"),
    expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000)
  });
  const bootstrap = await person.request("GET", "/api/bootstrap");
  assert.equal(bootstrap.status, 200, JSON.stringify(bootstrap.body));
  assert.deepEqual([bootstrap.body.pendingInvites, bootstrap.body.app.features.workspaceInvites], [[], false]);
  for (const [method, url, options] of [
    ["GET", "/api/workspace/invitations/pending"],
    ["POST", "/api/workspace/invitations/redeem", jsonApi("workspace-invitation-decisions", { token: "own-copy-invitation", decision: "accept" })],
    ["GET", "/api/workspace/invitations/resolve?filter%5Btoken%5D=own-copy-invitation"],
    ["GET", `/api/w/${slug}/invites`],
    ["POST", `/api/w/${slug}/invites`, jsonApi("workspace-invite-creations", { email: invited.email, roleSid: "member" })],
    ["DELETE", `/api/w/${slug}/invites/1`]
  ]) {
    assert.equal((await person.request(method, url, options)).status, 404, `${method} ${url}`);
  }
});
