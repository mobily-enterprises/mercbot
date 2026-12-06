import { defineFeature } from "@jskit-ai/kernel/server/features";

// What JSKIT reports when a home's people or invitations change.
const HOME_ENTITIES = new Set(["member", "invite", "workspace"]);

// An invitation's change, by the realtime event JSKIT names it with (D-36, D-271), in a copy with invitations on: one
// made or withdrawn is `workspace.invitations.received.changed` (its `invitation` created or deleted), whose id is the
// invitation's; one accepted or refused is `workspace.invitations.pending.changed`, whose id is the account that answered.
const RECEIVED = "workspace.invitations.received.changed";
const ANSWERED = "workspace.invitations.pending.changed";
const invitationChange = (event) => event.source === "workspace" && event.entity === "invitation";
const received = (event) => invitationChange(event) && event.realtime?.event === RECEIVED;
const answered = (event) => invitationChange(event) && event.realtime?.event === ANSWERED;

// When a home's people change, everyone who is or was in it hears, through notices so every
// server does (D-15). Its own feature, apart from HomesFeature: it reads memberships, and
// WorkspacesFeature takes HomesFeature's first home's name. And when an invitation is made, withdrawn, accepted or
// refused, the account it was sent to hears (`invitations`), and nobody else, so its open pages read their invitations
// again (the home switcher, D-36).
const HomeChangesFeature = defineFeature({
  id: "mercbot.homes.changes",
  domain: "homes",
  requires: {
    events: "runtime.events",
    notices: "mercbot.notices",
    memberships: "workspaces.memberships",
    workspaces: "workspaces.core"
  },
  /**
   * @param {object} capabilities
   * @param {import("@jskit-ai/kernel/server/types").RuntimeEvents} capabilities.events
   * @param {import("@local/notices/server/types").Notices} capabilities.notices
   * @param {import("@jskit-ai/workspaces-core/server/types").WorkspacesMemberships} capabilities.memberships
   * @param {{ services: { members: import("@jskit-ai/workspaces-core/server/types").WorkspaceMembersService } }} capabilities.workspaces
   */
  async setup({ events, notices, memberships, workspaces }) {
    events.register({
      id: "mercbot.homes.invitations",
      matches: (event) => event.type === "entity.changed" && (received(event) || answered(event)),
      async handle(event) {
        // Who answered, or the account the invitation was sent to, found by its email as JSKIT finds it (none before that
        // address has an account), read on no request: invitations and accounts are deployment-wide (`public`) tables.
        const people = answered(event) ? [event.entityId] : await workspaces.services.members.inviteRecipientUserIds(event.entityId, {});
        if (!people.length) return;
        await notices.publishEach("bots", people.map(String), { type: "invitations" })
          .catch((error) => console.warn("Telling someone of their invitation failed; they see it on their next read.", error));
      }
    });
    events.register({
      id: "mercbot.homes.changed",
      matches: (event) => event.type === "entity.changed" && event.source === "workspace" && HOME_ENTITIES.has(event.entity),
      async handle(event) {
        const homeId = event.entityId;
        // Everyone with a membership, whatever its status, including someone just removed, so their
        // page leaves. Memberships are deployment-wide (`public`), read here on no request.
        const people = (await memberships.listByWorkspaceId(homeId, {})).map((member) => member.userId).filter(Boolean);
        await notices.publishEach("bots", people, { type: "home-changed", homeId: String(homeId) })
          .catch((error) => console.warn("Telling people their home changed failed; they see it on their next read.", error));
      }
    });
    return {};
  }
});

export { HomeChangesFeature };
