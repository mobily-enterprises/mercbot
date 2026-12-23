// readable-check: allow no-direct-knex - infrastructure: a developer's evaluation run finds the person it signed up on its own disposable database
// The app's own server for our side of the agent cases (D-48, scripts/agent-evals-ours.mjs), so a Builder's look
// (app_try, D-334) draws: a draft screen's picture is the app's own page, opened by the server's browser on its loopback
// address and signed in by a ticket only the server that issued it can spend (draftPictures.js, pictureTickets.js), so
// the drawing is this server's, in the run's process, on the run's database. It serves the built client (`npm run
// build`), and its people sign up on it, so the one-off sign-in a Builder's look makes finds their account. It never
// claims the work servers share (D-131: routines, goals, replies, watches): those start as a server listens through
// Fastify ("onListen"), and this one listens through its HTTP server alone, so the run's own bots service carries every
// reply and goal as it does without it.
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { defineProvider } from "@jskit-ai/kernel/shared/capabilities";
import knexLib from "knex";
import { createServerWith } from "../server.js";

/** The country the run's people say they are in. */
const EVAL_COUNTRY = "US";
/** The password the run's people sign up with: nobody signs in with it. */
const PASSWORD = `Eval-look-${randomUUID()}!`;

/**
 * A person signing up on `app` (which signs them in), calling its routes by inject with their own cookies and CSRF
 * token, as a browser does.
 * @param {import("fastify").FastifyInstance} app
 * @param {string} email
 */
async function register(app, email) {
  const cookies = new Map();
  let csrf = null;
  const call = async (method, url, json) => {
    const response = await app.inject({
      method,
      url,
      payload: json,
      headers: {
        ...(json === undefined ? {} : { "content-type": "application/json" }),
        cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join("; "),
        ...(csrf ? { "x-csrf-token": csrf } : {})
      }
    });
    for (const cookie of response.cookies) cookies.set(cookie.name, cookie.value);
    const body = String(response.headers["content-type"] || "").includes("json") ? response.json() : null;
    if (body?.csrfToken) csrf = body.csrfToken;
    return { status: response.statusCode, body };
  };
  await call("GET", "/api/session");
  const signedUp = await call("POST", "/api/register", { email, password: PASSWORD });
  if (signedUp.status !== 201) throw new Error(`The eval person couldn't sign up on the look server: ${signedUp.status} ${JSON.stringify(signedUp.body)}`);
}

/**
 * The app's server, started on 127.0.0.1 in this process with `env` (testServerEnv(): the run's database and the
 * machine's basics, no outside service's key) and `chromium` on its PATH as `chromium`, as a server's packages give it.
 * Answers its `origin`, its `mercbot.apps` (whose screenPictures.drawDraft draws a Builder's look), `signUp()`, the id
 * of a new person signed up on it, with a country given, and `close()`.
 * @param {{ env: Record<string, string>, chromium: string }} settings
 */
export async function startLookServer({ env, chromium }) {
  const bin = await mkdtemp(path.join(os.tmpdir(), "mercbot-eval-look-"));
  await symlink(chromium, path.join(bin, "chromium"));
  const probe = {};
  const AppsProbe = defineProvider({
    id: "evals.look.apps",
    requires: { apps: "mercbot.apps" },
    setup: ({ apps }) => void Object.assign(probe, { apps })
  });
  const app = await createServerWith({
    runtimeEnv: {
      ...env,
      PATH: `${bin}:${env.PATH}`,
      AUTH_LOCAL_SESSION_SECRET: randomUUID(),
      AUTH_LOCAL_EMAIL_CONFIRMATION: "false",
      DB_CLIENT: "pg",
      HOST: "127.0.0.1",
      NODE_ENV: "test",
      APP_ENV: "test",
      PORT: "0",
      SERVER_SURFACE: "all"
    },
    gate: false,
    providers: [AppsProbe]
  });
  await app.ready();
  await new Promise((resolve, reject) => {
    app.server.once("error", reject);
    app.server.listen({ host: "127.0.0.1", port: 0 }, resolve);
  });
  const knex = knexLib({ client: "pg", connection: { host: env.DB_HOST, port: Number(env.DB_PORT) || 5432, user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME } });

  async function signUp() {
    const email = `eval-${randomUUID().slice(0, 8)}@example.test`;
    await register(app, email);
    const user = await knex("users").whereRaw("lower(email) = ?", [email]).first("id");
    // They have said where they are, as a person has before they build: their pages open on what they asked for, not on
    // "Where are you?" (MercbotCountryAsk.vue).
    await knex("person_countries").insert({ user_id: user.id, country: EVAL_COUNTRY });
    return String(user.id);
  }

  async function close() {
    await knex.destroy();
    await app.close();
    await rm(bin, { recursive: true, force: true });
  }

  // The address it really listens on, so its origin says where it can be reached.
  const { address, port } = app.server.address();
  return { origin: `http://${address}:${port}`, apps: probe.apps, signUp, close };
}
