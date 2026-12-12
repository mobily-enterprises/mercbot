import { filesHandles, startFilesServer } from "./filesServer.mjs";
import { requestContextOptions } from "./requestContextOptions.mjs";
import { connectTestDatabase } from "./testDatabase.mjs";

// A server of its own, for fileMoves.toolbox.js: an owner chooses other storage for a home here, so this server
// claims the move of its files and runs it, until the test kills it with its rclone (as a server's whole process group
// goes when it dies). It runs until it's killed: the test sees the move under way by the uploads its stand-in Drive takes.
const { env, homeId, userId, choice } = JSON.parse(process.argv[2]);
const knex = await connectTestDatabase();
const handles = await filesHandles(knex, { after() {} });
const { storage } = await startFilesServer({ handles, env });
const owner = requestContextOptions({ user: { id: userId }, workspace: { id: homeId, name: "Moving test" }, permissions: ["workspace.settings.update"] });
await storage.choose(homeId, choice, owner);
