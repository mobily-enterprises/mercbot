import assert from "node:assert/strict";
import test from "node:test";
import { homeOf } from "../../packages/homes/src/server/homeOf.js";

// The current home and person on a request (homeOf.js, D-36), the one place feature routes read them: JSKIT fills
// request.workspace, request.user and request.membership before a home's route runs, and a request missing either is
// refused in Mercbot's words, never read as some home or nobody's.
const REFUSED = { status: 403, code: "homes_home_required", message: "This needs a home you belong to." };
const said = (error) => ({ status: error.status, code: error.code, message: error.message });

test("a request with no home is refused as needing a home the person belongs to", () => {
  assert.throws(() => homeOf({ user: { id: 7 } }), (error) => {
    assert.deepEqual(said(error), REFUSED);
    return true;
  });
});

test("a request with no person is refused as needing a home the person belongs to", () => {
  assert.throws(() => homeOf({ workspace: { id: 3, slug: "harbour" } }), (error) => {
    assert.deepEqual(said(error), REFUSED);
    return true;
  });
});

test("a request with its home and person answers them as numbers, with the person's role and permissions", () => {
  const request = {
    workspace: { id: "3", slug: "harbour" },
    user: { id: "7" },
    membership: { roleSid: "admin" },
    permissions: ["workspace.settings.update"]
  };
  assert.deepEqual(homeOf(request), { workspaceId: 3, slug: "harbour", userId: 7, role: "admin", permissions: ["workspace.settings.update"] });
});

test("a request with no membership's role or permissions reads as a member with none", () => {
  assert.deepEqual(homeOf({ workspace: { id: 3, slug: "harbour" }, user: { id: 7 } }), {
    workspaceId: 3, slug: "harbour", userId: 7, role: "member", permissions: []
  });
});
