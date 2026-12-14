// Moves each bot's old "X notes" file in /files/chat into its notes, then deletes the file (D-305;
// packages/bots/src/server/notesMove.js, imported by its package name, as an app holding Mercbot's packages only as
// installed ones reaches it). Run it with the server's own environment, from the app's folder: a dry run unless
// --write is given. With a files bucket, give it MERCBOT_FILES_DIR=<an empty folder of its own>.
// Usage: npm run notes:move [-- --write]
import { runNotesMove } from "@local/bots/server/notesMove";
import { openStandaloneFiles } from "@local/files/server/standaloneFiles";
import { loadEnvFile } from "../server/lib/envFile.js";

loadEnvFile();
process.exitCode = await runNotesMove({
  argv: process.argv.slice(2),
  env: process.env,
  print: (line) => console.log(line),
  warn: (line) => console.error(line),
  openFiles: openStandaloneFiles
});
