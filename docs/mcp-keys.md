# Connecting with a key: the MCP key contract

How Mercbot connects to an app whose MCP server signs in with a key rather than a sign-in page, and acts there as one
of the app's users (D-288, D-290). It is the shape of JSKIT's MCP endpoint (`assistantMcp`). An app that follows it
declares, in its `plugin.json`, its `mcp` block with `"actAs": "email"` and `credentials: { kind: "mcp-key" }` (CompAS,
`plugins/compas`, is the first). Mercbot's side is `packages/integrations/src/server/mcpKeyCredentials.js`,
`connectorAccounts.js` and `connector.js`; the stand-in its tests use, `tests/support/fakeKeyMcp.mjs`, answers as this
page says (`tests/server/fakeKeyMcp.test.js`).

## Two kinds of key

| | User key | Super key |
|---|---|---|
| Who makes it, at the app | any user, for themselves | an admin of the app |
| Who it acts as | only the user who made it | any user of the app the request names |
| Names the user it acts as | nobody (no `Act-As-User`); naming its own maker is allowed | always, in `Act-As-User` |
| In Mercbot | a person's own key, in their own account | the home's key, added by the home's owners and admins |
| Used for | only the turns of the person who added it | the turns of everyone in the home without a user key of their own, each as them |

A person's own user key wins over the home's super key: a turn of a person with a user key always uses it.

## Requests

Every request Mercbot sends is a Streamable HTTP MCP request:

```
POST <address>
Authorization: Bearer <key>
Act-As-User: <user id or sign-in email>      (super key only)
Content-Type: application/json
Accept: application/json, text/event-stream
```

- `<address>` is the app's MCP address each account gives (`mcp.address`). An app whose plugin names a path (`mcp.address.path`) has it added only when the person gives a bare host; CompAS names none, so its address is a workspace's MCP address, `https://<host>/api/w/<workspace>/mcp`, given in full, and a bare host is explained instead of guessed at.
- The key goes only to that address. Mercbot never renews it and never sends it anywhere else.
- **A user key's request names nobody.** It has no `Act-As-User` header. The app acts as the key's maker.
- **A super key's request names the person whose turn it is** in `Act-As-User`, by the email address they sign in to
  Mercbot with. Mercbot takes that address from who the call is for, which the server sets. It never comes from
  anything a bot or a person types. Mercbot sends the address on every call; it never caches an id in its place.
- GET and DELETE are not used for these apps. The app may answer them `405` with `Allow: POST`.

## What the app answers

| Case | Status | Reply |
|---|---|---|
| The key is good and the user named (or the maker) is acted as | `200` (`202` for a notification) | `Acting-As-User: <user id>` on every answer, naming the user acted as |
| The key is unknown, revoked or expired | `401` | `WWW-Authenticate: Bearer error="invalid_token"` |
| A user key names someone other than its maker | `403` | a JSON body `{ "error": "<words>" }` |
| A super key names a user the app doesn't have, or one it may not act as | `403` | a JSON body `{ "error": "<words>" }` |
| A super key names nobody | `400` | a JSON body `{ "error": "<words>" }` |

The app must never fall back to another user: a `403` or `400` is the whole answer. It must not act as the key's
maker in place of a user it was asked for and couldn't find.

What Mercbot does with each:

- **`401`**: the key is no good. Mercbot signs the account out, and its person (for the home's key, an owner or admin)
  enters a new key in Connect accounts.
- **`403` to a request that named someone**: the key is still good, but the app won't act as that person. For the
  home's key, the account stays connected and the person is told to connect their own:
  `integrations_key_person_unmatched`, 409.
- **`429`**, or **`503`** with `Retry-After`: the app is busy, as for any connected app (D-96).

## Checking a key before it's kept

The person picks whose key it is where they add it: **My own key**, or **The home's key**. Only the home's owners and
admins are offered the home's key, and the server refuses anyone else (`integrations_home_key_forbidden`, 403).
Mercbot then tries the key twice before it keeps anything:

1. **Naming the person adding it**: `initialize`, then `tools/list`, with `Act-As-User: <their sign-in email>`.
   - A user key: the app answers only if that person made it. A `403` means it's someone else's key
     (`integrations_key_not_yours`).
   - A super key: the app answers only if it has a user with that address. A `403` means it hasn't
     (`integrations_key_person_unmatched`).
   - A `401` means the key is no good (`integrations_key_refused`).
2. **Naming nobody**: `initialize`, then `tools/list`, with no `Act-As-User`.
   - A user key must be taken. If it's refused (`400` or `403`), the key acts for anyone it names, so it's a super key
     (`integrations_key_acts_for_anyone`).
   - A super key must be refused. If it's taken, the key acts only as its maker, so it's a user key
     (`integrations_key_acts_as_maker`).

Until CompAS pins the JSKIT release with jskit-ai#511, CompAS refuses every user key's call with `403`, so step 2
reports a person's own CompAS key as acting for anyone (`integrations_key_acts_for_anyone`). That's CompAS's to fix
with #511; Mercbot doesn't work around it.

Only a key that passes both is sealed and kept, with its kind (`{ key, keyKind: "user" | "home" }`), and the actions
listed in step 1 become the switches on the app's page.

## While it's used

- A person's own key is used only on their own turns. A call for anyone else with it is refused before anything is
  sent (`integrations_key_not_theirs`, 403), whatever chose the account.
- The home's key names the person whose turn it is on each call. A turn with no person, or a person with no sign-in
  address, is refused before anything is sent (`integrations_key_person_unknown`, 409).
- A person with neither key is told to connect their own app in Connect accounts. They never get someone else's account.
