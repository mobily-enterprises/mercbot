import { createTool, textPart } from "@jskit-ai/agent/server";
import { z } from "zod";
import { commandDataHandler } from "./bulkData.js";
import { listInWords } from "@local/account/list-in-words";
import { GITHUB_CARD, githubCommandKey } from "./githubCommands.js";
import { inputOnce } from "./toolInputs.js";

/** A command result that was cut says how to read the rest (D-48). */
function withWholeOutput(result, run) {
  return result?.truncated && run
    ? {
        ...result,
        wholeOutput:
          `The output was cut. All of it is in /runs/${run}.log on your command line (grep, tail and sed work on it), or read it in ` +
          `parts with read_command_output, run ${run}.`
      }
    : result;
}

/**
 * The one line a reply's commands leave in the chat: each command's own reason, never the last one's for them all (two
 * named, then how many more); a command still running in the background says so with its reason.
 * @param {Array<{ why: string, running?: boolean }>} commands in the order they ran
 */
export function commandsLine(commands) {
  const last = commands.at(-1);
  if (last.running) return `Working on it in the background: ${last.why}`;
  if (commands.length === 1) return `Ran a command: ${last.why}`;
  const whys = [...new Set(commands.map((command) => command.why))];
  const named = whys.length > 3 ? `${whys.slice(0, 2).join(", ")} and ${whys.length - 2} more` : listInWords(whys);
  return `Ran ${commands.length} commands: ${named}`;
}

// Each tool's input, made once as the module loads: every turn offers the same schema, which the agent converts once.
const CHECK_COMMAND_INPUT = z.object({ run: z.string().min(1).max(30) });
const READ_COMMAND_OUTPUT_INPUT = z.object({ run: z.string().min(1).max(30), from_line: z.number().int().min(1).optional() });

/**
 * The command line (D-47): a bash script in the gVisor toolbox, on the folders of the bot's seat in this chat (R6),
 * reaching public internet addresses through Mercbot's gateway (D-126). A reply's commands leave one line in the chat,
 * opening to each script and its output. A command that names a GitHub repository runs signed in to it alone (D-128),
 * once the person the turn works for let the bot use it on its card.
 * @param {object} shared
 * @param {import("@local/files/server/types").Files} shared.files
 * @param {import("./types.js").Place} shared.place
 * @param {string} shared.homeId
 * @param {string} shared.botId
 * @param {string} shared.chatBotId the bot's seat in this chat, whose runs these are
 * @param {string} shared.userId who the turn works for
 * @param {boolean} shared.viaBot
 * @param {object[]} shared.before
 * @param {string[]} shared.attempted
 * @param {Set<string>} shared.saved
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} shared.call the turn's call options
 * @param {import("@local/integrations/server/types").Integrations} shared.integrations the person's own GitHub (D-128)
 * @param {import("./types.js").GithubRepoRepository} shared.githubRepos the repositories they let bots use
 * @param {string} shared.botName
 * @param {object[]} shared.after the cards under the reply, where a bot asks to use a repository
 * @param {ReturnType<typeof import("./bulkData.js").createBulkData> | null} [shared.bulkData] the bot's bulk actions, which its
 *   commands reach with `mercbot-data` (D-183). The tool's words offer it wherever the bot has them (D-274: work another
 *   bot asked for sends the same start); a command another bot asked for, whose files are only read, is refused it
 */
export function buildCommandTools({
  files,
  place,
  homeId,
  botId,
  chatBotId,
  userId,
  viaBot,
  before,
  attempted,
  saved,
  call,
  integrations,
  githubRepos,
  botName,
  after,
  bulkData = null
}) {
  const tools = {};
  // GitHub in commands (D-128): where this copy has its GitHub App, for work the person asked for themselves. The tool's
  // words and input offer it wherever the copy has the app, the same in every kind of chat and work (D-274), and work
  // another bot asked for is refused it as it runs.
  const githubOffered = integrations.connections.github.ready();
  const githubReady = !viaBot && githubOffered;
  const failed = (error) => ({ error: error.message });
  const recordCommand = (run, script, why) => {
    const command = {
      why,
      script: script.slice(0, 4000),
      output: String(run.output || "").slice(-3000),
      exitCode: run.exitCode ?? null,
      run: run.run,
      running: run.status === "running"
    };
    const last = before.at(-1);
    const commands =
      last?.kind === "event" && last.body.icon === "command" && last.body.commands ? [...last.body.commands, command] : [command];
    const line = { kind: "event", role: "system", body: { text: commandsLine(commands), icon: "command", commands } };
    if (commands.length > 1) before[before.length - 1] = line;
    else before.push(line);
  };
  /** A card asking to use `repository`, once a reply; what the bot is told meanwhile. */
  function askForRepository(card) {
    const same = card.body.repository.id;
    if (!after.some((message) => message.body?.purpose === GITHUB_CARD && message.body.repository?.id === same)) after.push(card);
    return {
      status: "waiting_for_approval",
      note:
        `Nothing ran. The person has a card asking whether you may use ${card.body.repository.fullName}; say in a line what you'd do ` +
        "there and that it's waiting for their OK. Their answer comes back to you, and then you run the command again."
    };
  }
  async function runCommand({ why, script, seconds, github, tables = false }) {
    attempted.push("run_command");
    // Offered in the tool's words wherever the bot has its tables, so work another bot started sends the same start as
    // the person's own (D-274), and refused here in that work.
    if (tables && (viaBot || !bulkData)) return { error: "mercbot-data isn't available in work another bot asked for: use your data tools." };
    let secret = null;
    if (github) {
      if (!githubReady) return { error: "Commands can't sign in to GitHub here." };
      const key = await githubCommandKey({ integrations, githubRepos, bot: { botId, chatBotId, botName }, call }, github);
      if (key.error) return { error: key.error };
      if (key.card) return askForRepository(key.card);
      secret = key.secret;
    }
    try {
      // Asked by another bot, not the person (D-46): the chat's files and the home's can only be read, so nothing a
      // bot was talked into can change them.
      const run = await files.shell.start({
        place,
        workspaceId: homeId,
        botId,
        chatBotId,
        userId,
        why,
        script,
        readOnly: viaBot ? ["chat", "shared"] : [],
        ...(seconds ? { maxSeconds: seconds } : {}),
        ...(secret ? { secret } : {}),
        // mercbot-data (D-183): the bot's tables as its tools reach them, for this command alone, which then runs in a
        // sandbox of its own.
        ...(tables ? { data: { handle: commandDataHandler(bulkData) } } : {})
      });
      if (run.status === "unavailable" || run.status === "busy") return { error: run.error };
      recordCommand(run, script, why);
      for (const changed of run.changed || []) saved.add(changed);
      return withWholeOutput(run, run.run);
    } catch (error) {
      return failed(error);
    }
  }
  tools.runCommand = createTool(
    Object.freeze({
      id: "run_command",
      description:
        // The same words in every kind of chat (D-274): what a private chat only reads, its place mounts read-only (D13).
        "Run a bash script on your own Linux computer's command line, for work on files and code: video and audio (ffmpeg), pictures (ImageMagick), reading scanned pages (tesseract), PDFs (qpdf, pdftotext, gs), data (Python with pandas, numpy, matplotlib, openpyxl; sqlite3, jq), documents (pandoc, python-docx, python-pptx), archives, Node.js with npm, git, curl, and ordinary Unix tools with pipes and loops. It sees only your folders (/files/chat, /files/bot, /files/shared; in a private chat /files/bot and /files/shared can only be read), /work for in-between files, kept until your job is done and shown to nobody, and a scratch /tmp emptied after each run. It reaches the public internet through Mercbot's gateway, as your browser does: git clone over https, downloads with curl, Python or Node, and packages installed with npm or pip for the job. Each run starts from the same clean toolbox, so what it installs outside your folders is gone next time. It has no ssh (use a repository's https:// address)" +
        (githubOffered
          ? ". To work on one of the person's GitHub repositories (clone a private one, push a branch, gh pr create, gh issue), name it in github (owner/name): that command runs with gh and git signed in to GitHub for that repository alone, as Mercbot's GitHub App, and the key ends with it. The first time, the person gets a card to let you use it; stop and wait for their answer. Work on a branch of your own and open a pull request; push to the default branch only when they ask you to, and suggest protecting it with a branch rule on GitHub. Never write the key into a file, a remote's address or the output."
          : " and no GitHub sign-in, so it can't push.") +
        (bulkData
          ? " To read or change many of this home's records from a script, set tables: true and use mercbot-data in it, with the " +
            "access your data tools have: mercbot-data tables; mercbot-data export TABLE [--where FORMULA] -o file.csv; " +
            "mercbot-data import TABLE file.csv [--check]; mercbot-data change TABLE file.csv [--check] (an id column names each " +
            "record). Every row is checked before any is written, so a script can clean a file and load it in one go."
          : "") +
        " Private and local network addresses and mail ports are refused. Check what you made (ls, ffprobe, head) and fix errors by running again. A command still running after 2 minutes carries on in the background and you're woken here when it ends.",
      inputSchema: inputOnce(`run_command:${Boolean(bulkData)}:${githubOffered}`, [], () => z.object({
        why: z
          .string()
          .min(3)
          .max(160)
          .describe("What it does, in a few plain words for the person, e.g. Making a GIF of the first 5 seconds"),
        script: z.string().min(1).max(20000).describe("The bash script"),
        seconds: z.number().int().min(5).max(1800).optional().describe("Most it may take in total; default 30 minutes"),
        ...(bulkData
          ? { tables: z.boolean().optional().describe("true when the script uses mercbot-data: it runs in a sandbox of its own, with this home's tables") }
          : {}),
        ...(githubOffered
          ? { github: z.string().min(3).max(140).optional().describe("The person's GitHub repository this command works on, as owner/name, to run signed in to it") }
          : {})
      })),
      execute: (input, options) => runCommand(input, options)
    })
  );
  /** A command of this seat's in this chat, as read_command_output reads them: never another's the chat's reader reaches. */
  async function checkCommand({ run }) {
    const own = await files.commandOutput(run, chatBotId, call).catch(failed);
    if (own?.error) return own;
    if (!own) return { error: "There's no such command in this chat." };
    return withWholeOutput(await files.shell.check(run, call).catch(failed), run);
  }
  tools.checkCommand = createTool(
    Object.freeze({
      id: "check_command",
      description: "See how a command that went on in the background is doing: its status, output so far and the files it changed.",
      inputSchema: CHECK_COMMAND_INPUT,
      execute: (input, options) => checkCommand(input, options)
    })
  );
  /** The whole of a command's output when its result was cut (D-48), from this chat's runs only. */
  async function readCommandOutput({ run, from_line: fromLine = 1 }) {
    if (!/^\d+$/u.test(run)) return { error: "Give the run number from run_command or check_command." };
    const found = await files.commandOutput(run, chatBotId, call);
    if (!found) return { error: "There's no such command in this chat." };
    if (found.status === "running") return { error: "It's still running; check_command shows its output so far." };
    const whole = await files.shell.wholeOutputOf({ id: found.id, chatBotId: found.chatBotId });
    if (whole === null) {
      return {
        note: "Its output wasn't cut, so the result already showed all of it (or a week has passed and it's gone).",
        output: found.output
      };
    }
    const { lines, shown } = textPart(whole, fromLine);
    return { run, lines, output: shown };
  }
  tools.readCommandOutput = createTool(
    Object.freeze({
      id: "read_command_output",
      description:
        "Read the whole output of a command whose result was cut (it says so), in parts: give the run number, and from_line to carry on where the last part stopped. On the command line the same output is the file /runs/<run>.log, for grep, tail and the like.",
      inputSchema: READ_COMMAND_OUTPUT_INPUT,
      execute: (input, options) => readCommandOutput(input, options)
    })
  );
  return tools;
}
