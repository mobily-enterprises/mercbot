import { newPeople } from "./homes.mjs";

// The people of an apps test's home (appsHome): its own person made its owner, and people of the test's own made
// members beside them.

/**
 * The home's own person (appsHome's `userId`) made its owner: appsHome makes the home theirs but no membership, which
 * a role in the home and naming the person using an app read.
 * @param {{ knex: import("knex").Knex, workspaceId: string, userId: string }} home
 */
export async function ownerMember(home) {
  await home.knex("workspace_memberships")
    .insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" })
    .onConflict(["workspace_id", "user_id"])
    .merge();
}

/**
 * A person of the test's own named `name`, made a `role` member of the home, and removed by `cleanup` when the test
 * ends (on a cleanupStack, before the home); their id.
 * @param {{ knex: import("knex").Knex, workspaceId: string }} home
 * @param {{ after: (work: () => unknown) => void }} cleanup
 * @param {string} name
 * @param {string} [role]
 */
export async function addMember(home, cleanup, name, role = "member") {
  const [id] = await newPeople({ knex: home.knex, cleanup }, [name]);
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: id, role_sid: role, status: "active" });
  return id;
}
