import assert from "node:assert/strict";
import test from "node:test";
import { createSednaCredentials } from "../../packages/integrations/src/server/sednaCredentials.js";

// Who a person is in Sedna, by their sign-in address (D-93, appPeople.js): Sedna's API filters users by individual
// address but not by SSO address, so the address is looked for with Sedna's search, read to its end. A stand-in for
// Sedna's /user answers as its API does (filter[user.search], filter[user.individualEmail], page[limit], page[offset],
// meta.total), with no database.

/** Sedna's users: `decoys` whose address holds Pat's, then Pat, known to Sedna by Pat's address as their SSO one. */
function sednaWith(decoys) {
  const users = [
    ...Array.from({ length: decoys }, (_, at) => ({ id: String(at + 1), firstName: "Crew", lastName: String(at + 1), individualEmail: `crew${at + 1}pat@acme.example`, ssoEmail: null })),
    { id: "999", firstName: "Pat", lastName: "Doe", individualEmail: "p.doe@acme.example", ssoEmail: "pat@acme.example" }
  ];
  const asked = [];
  const fetch = async (url) => {
    const address = new URL(url);
    const query = address.searchParams;
    asked.push(`${address.pathname.replace("/platform/2019-01-01", "")}${address.search ? `?${decodeURIComponent(address.search.slice(1))}` : ""}`);
    if (address.pathname.endsWith("/user/999/team")) return Response.json({ data: [{ id: "11", attributes: { name: "Ops" } }] });
    const search = String(query.get("filter[user.search]") || "").toLowerCase();
    const exact = String(query.get("filter[user.individualEmail]") || "").toLowerCase();
    const found = users.filter((user) => (!search || `${user.individualEmail} ${user.ssoEmail || ""}`.includes(search)) && (!exact || user.individualEmail === exact));
    const offset = Number(query.get("page[offset]")) || 0;
    const limit = Number(query.get("page[limit]")) || 100;
    const data = found.slice(offset, offset + limit).map(({ id, ...attributes }) => ({ id, type: "user", attributes }));
    return Response.json({ data, meta: { total: found.length } });
  };
  return { asked, access: { token: "key", fetch } };
}

test("a person whose address is Sedna's SSO one is found past the search's first page, read to its end", async () => {
  const sedna = createSednaCredentials();
  const { asked, access } = sednaWith(130);
  const pat = await sedna.person({ values: { tenant: "acme" }, access, address: "Pat@acme.example" });
  assert.deepEqual(pat, {
    id: "999", name: "Pat Doe", email: "p.doe@acme.example", emails: ["p.doe@acme.example", "pat@acme.example"], teams: [{ id: "11", name: "Ops" }]
  });
  assert.deepEqual(asked, [
    "/user?filter[user.search]=pat@acme.example&page[limit]=100&page[offset]=0",
    "/user?filter[user.search]=pat@acme.example&page[limit]=100&page[offset]=100",
    "/user/999/team"
  ]);
});
