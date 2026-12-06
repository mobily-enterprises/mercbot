// Brings a files folder a server kept without a files bucket into the bucket (D-91;
// packages/files/src/server/filesImport.js, imported by its package name, as an app holding Mercbot's packages only as
// installed ones reaches it). Run it with the server's own environment, from the app's folder: a dry run unless
// --write is given.
// Usage: npm run files:import -- <folder> [--write]
import { runFilesImport } from "@local/files/server/filesImport";
import { loadEnvFile } from "../server/lib/envFile.js";

loadEnvFile();
process.exitCode = await runFilesImport({
  argv: process.argv.slice(2),
  env: process.env,
  print: (line) => console.log(line),
  warn: (line) => console.error(line)
});
