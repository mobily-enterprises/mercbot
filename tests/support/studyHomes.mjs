// Study's test homes (tests/server/appsStudy*.integration.test.js): one whose main bot does the scripts' AI work, and
// a home's record files kept in a folder of the test's own.
import { appsHome, botDirectoryOf } from "./appsHome.mjs";
import { fileStoreIn, tempFolder } from "./tempFolder.mjs";

/** A test home whose main bot (Otto) does the scripts' AI work, as a home's does. */
export async function homeWithBot(cleanup, knex, slug) {
  const bots = botDirectoryOf(knex);
  let mainBot = null;
  const faces = async () => [{ id: mainBot, name: "Otto", main: true, archived: false }];
  const home = await appsHome(cleanup, { slug, knex, records: { ...bots, directory: { ...bots.directory, homeBotFaces: faces } } });
  mainBot = String((await knex("bots").insert({ workspace_id: home.workspaceId, made_by: home.userId, name: "Otto", color: "#1E86FC" }).returning("id"))[0].id);
  return home;
}

/**
 * Record files (a book's text, a lesson's picture) for `home`'s apps, kept in a new folder named from `prefix`, as a home
 * without storage of its own keeps them; the folder goes with `owner`'s after. Answers the folder.
 * @param {{ apps: { useRecordFiles: Function } }} home
 * @param {{ after: (work: () => unknown) => void }} owner
 * @param {string} prefix
 */
export async function recordFilesIn(home, owner, prefix) {
  const dir = await tempFolder(owner, prefix);
  const store = fileStoreIn(dir);
  home.apps.useRecordFiles({
    write: store.writeRecordFile,
    remove: store.removeRecordFile,
    real: async (homeId, virtualPath) => (await store.existingFile(store.homePlace(homeId), virtualPath)).real
  });
  return dir;
}
