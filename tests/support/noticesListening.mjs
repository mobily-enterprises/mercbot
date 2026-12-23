import pg from "pg";
import { createNotices } from "../../packages/notices/src/server/notices.js";

/**
 * A `newClient` for createNotices (notices.js) whose clients call `answered()` once their LISTEN is answered: from then
 * on every notice published reaches the notices, so nothing is sent and waited for to find out.
 * @param {() => void} answered
 */
export function listenWatchingClient(answered) {
  return (config) => {
    const client = new pg.Client(config);
    const query = client.query.bind(client);
    client.query = (...args) => {
      const result = query(...args);
      if (/^LISTEN /u.test(String(args[0]))) result.then(() => answered(), () => {});
      return result;
    };
    return client;
  };
}

/**
 * Notices of a test's own whose `listened` resolves once their listening connection's LISTEN is answered (a started
 * feature's notices have theirs as startApps' `listened`, appsFeatures.mjs).
 * @param {import("knex").Knex} knex
 */
export function listenedNotices(knex) {
  let answered;
  const listened = new Promise((resolve) => (answered = resolve));
  const notices = createNotices({ knex, newClient: listenWatchingClient(() => answered()) });
  return { notices, listened };
}
