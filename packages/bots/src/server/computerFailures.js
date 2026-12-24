import { AppError } from "@jskit-ai/kernel/server/runtime/errors";

// What the bot is told of a start that failed when the computer can't say more: the words its people see then
// (computerStarts.js START_FAILED).
const COULD_NOT_START = "The computer couldn't start.";

/**
 * A computer step's failure in words for the bot, and so for the person it tells. A step wakes the computer first, and a
 * start that failed throws its own error, which can name a server path or a program's output (`tar failed:
 * /srv/…`): so unless the error was written for people (a refusal, one marked `toldPeople`, one still going, a Retry's),
 * the computer's status says what happened: a step that failed on an awake computer, in its own words; else the start's
 * failure as the computer tells its people (its status' `error`), or that it couldn't start when it can't say.
 * @param {{ status: (computerId: string) => any }} computer the chat's computer, whose status says `{ state, error }`
 * @param {string} computerId
 * @param {any} error
 */
export async function computerFailure(computer, computerId, error) {
  const refusal = error instanceof AppError || (error?.statusCode >= 400 && error.statusCode < 500);
  if (refusal || error?.toldPeople || error?.stillGoing || error?.retried) return String(error.message);
  // Read as it answers: the service's status is a promise, a server's own manager answers at once (computerManager.js).
  const now = await Promise.resolve().then(() => computer.status(String(computerId))).catch(() => null);
  if (now?.state === "awake") return String(error?.message || error);
  return now?.error || COULD_NOT_START;
}
