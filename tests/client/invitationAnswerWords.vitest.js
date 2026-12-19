import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// When an answer to a home's invitation fails for a reason the server didn't put in words (the connection dropped, or a
// 5xx with no Mercbot code), the person reads Mercbot's own sentence beside the invitation, never the transport's.
// JSKIT's routes (GET /api/workspace/invitations/pending, POST /api/workspace/invitations/redeem) are a stand-in whose
// redeem fails as JSKIT's HTTP client throws.
const world = vi.hoisted(() => ({ failure: null }));
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url) {
      if (url === "/api/workspace/invitations/pending") {
        return { data: { type: "workspace-pending-invitations", id: "7", attributes: { pendingInvites: [TOM] } } };
      }
      if (url === "/api/workspace/invitations/redeem") throw world.failure;
      throw new Error(`No stand-in for ${url}`);
    }
  })
}));

const { config } = await import("../../config/public.js");
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { useInvitations } = await import("../../src/components/mercbot/homesApi.js");

/** An invitation as JSKIT's pending route lists it (workspacePendingInvitationsService mapPendingInvite). */
const TOM = {
  id: "2", workspaceId: "20", workspaceSlug: "tom", workspaceName: "Tom's home", workspaceAvatarUrl: "", roleSid: "admin",
  roleLabel: "Admin", status: "pending", expiresAt: "2026-12-13T09:00:00.000Z", token: "token-2"
};
// JSKIT's client (http-runtime): a dropped connection (buildNetworkError) and a 5xx whose body named nothing.
const FAILURES = [
  ["a dropped connection", () => Object.assign(new Error("Network request failed."), { status: 0, messageCode: "http.request.networkFailed" }), "Couldn't reach Mercbot. Check your connection and try again."],
  ["a 5xx with no words of Mercbot's", () => Object.assign(new Error("Request failed with status 500."), { status: 500 }), "Something went wrong on Mercbot's side. Try again."]
];

beforeEach(async () => {
  config.workspaceInvitations.enabled = true;
  setCurrentHome("casa");
  await useInvitations().loadInvitations({ fresh: true });
});
afterEach(() => {
  config.workspaceInvitations.enabled = false;
});

describe("an invitation's answer that failed", () => {
  for (const [what, failure, why] of FAILURES) {
    it(`says beside the invitation that it couldn't be answered after ${what}`, async () => {
      world.failure = failure();
      const invitations = useInvitations();
      const answered = await invitations.answerInvitation(invitations.invitations.value[0], "accept");
      expect([answered, invitations.refusals.value]).toEqual([false, { "token-2": `That invitation couldn't be answered. ${why}` }]);
    });
  }
});
