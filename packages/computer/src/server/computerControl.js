import { resolveAuditActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { hostOf } from "./webPage.js";

// What a computer's sign-ins are (D16): a website's, a coding tool's, or Sedna's (D-93).
const SIGN_IN_KINDS = new Set(["site", "coding", "sedna"]);

// Taking over a chat's computer (D16). A chat's computer (D-197) is the chat's, so anyone who can open the chat can take
// it over, from its leader or from another person, and anyone who can open it can hand it back. While a person has
// control the bot doesn't act on it (`heldOff`); a computer that goes to sleep is its leader's again (computerRecords).
// Each take-over and hand-back is a line in the chat, and the chat's people and whoever did it hear of it, on any
// server: a "messages" event for the line and a "computer" event for the control, on bot-events, and the computer's own
// notice for its screens.

/** What a computer the caller can't reach answers: the same 404 whether it's missing or in a chat they can't open. */
const computerNotFound = () => new AppError(404, "That computer isn't here.", { code: "computer_not_found" });

// A paste (D-282): put into the computer's browser exactly, at most PASTE_MOST characters; with another window in front,
// typed key by key by the person's page, at most TYPED_MOST (about 9 seconds' typing), and only what its keyboard types:
// printable ASCII, line ends and tabs (src/components/mercbot/computerPaste.js holds the page to the same).
export const PASTE_MOST = 20000;
export const TYPED_MOST = 5000;
const TYPABLE = /^[\x20-\x7e\n\t]*$/u;

/** A count of characters, as people read it: "1,234". */
const counted = (count) => count.toLocaleString("en-US");

/** What taking over a computer that didn't start answers. */
const notStarted = () => new AppError(409, "This chat's computer couldn't start. Try again in a minute.", { code: "computer_not_started" });

/** The person a call is for: the signed-in user, or the person work is done for. */
function personOf(options) {
  const person = resolveAuditActorId(options?.context);
  if (!person) throw new TypeError("Taking over a computer is a person's: the call has none.");
  return String(person);
}

/**
 * @param {object} dependencies
 * @param {import("./types.js").ComputerRecords} dependencies.records
 * @param {{ computerOf: Function }} dependencies.directory records.directory: a computer's chat, as the caller may read it
 * @param {{ names: Function, people: Function }} dependencies.chats records.chats
 * @param {{ append: Function }} dependencies.messages records.messages
 * @param {import("@local/notices/server/types").Notices} dependencies.notices
 * @param {(computerId: string) => Promise<unknown>} dependencies.wake wakes the computer wherever it runs
 * @param {(computerId: string, text: string) => Promise<{ inserted: boolean }>} dependencies.insert puts a paste into the
 *   computer's browser wherever it runs, when its page has the focus (computerManager.js paste)
 * @param {() => object} dependencies.system the computer feature's system context, as call options: the bot's own calls
 *   run on no request
 */
export function createComputerControl({ records, directory, chats, messages, notices, wake, insert, system }) {
  /** The computer as the caller may reach it, its chat's (`{ computerId, chatId, chatKind, workspaceId }`), or a 404. */
  async function placeOf(computerId, options) {
    const found = await directory.computerOf(String(computerId), options);
    if (!found) throw computerNotFound();
    return found;
  }

  /** A control `{ userId, since }` with its person's name, or null. */
  async function named(control, options) {
    if (!control) return null;
    const names = await chats.names([control.userId], options);
    return { ...control, name: names.get(control.userId) || "Someone" };
  }

  /** The chat's people and whoever did it hear of the line and the control, on any server; a failure only warns. */
  async function tell(found, control, actorId, options) {
    const people = (await chats.people(found.chatId, options)).map((person) => String(person.user_id));
    const to = [...new Set([...people, actorId])];
    await Promise.all([
      notices.publishEach("bots", to, { type: "messages", chatId: found.chatId }),
      notices.publishEach("bots", to, { type: "computer", chatId: found.chatId, control }),
      notices.publish("computer", found.computerId, {})
    ]).catch((error) => console.warn("Telling people a computer changed hands failed; they see it on their next read.", error));
  }

  /** The line in the chat, as Mercbot's own (system lines aren't anyone's unread). */
  function line(found, text, control) {
    return {
      role: "system",
      kind: "event",
      body: { text, icon: "computer", computer: { chatId: found.chatId, control: control?.userId ?? null } }
    };
  }

  /**
   * The caller takes over the bot's computer in a chat they can open: it wakes for them if it's asleep. Taking it from
   * another person names them; taking it again changes nothing. Answers `{ messages, control }`: the line posted and
   * who has control now.
   */
  async function takeOver(computerId, options) {
    const found = await placeOf(computerId, options);
    const userId = personOf(options);
    const current = await records.control(found.computerId);
    if (current?.userId === userId) return { messages: [], control: await named(current, options) };
    // A wake that failed (its browser or desktop didn't start) is this refusal too, its reason on the computer's own
    // screen; one the wake refused itself (every computer busy, a server stopping) keeps its own words and code.
    await wake(found.computerId).catch((error) => {
      throw error instanceof AppError ? error : notStarted();
    });
    const changed = await records.giveControl(found.computerId, userId);
    if (!changed) throw notStarted();
    const names = await chats.names([userId, changed.before?.userId].filter(Boolean), options);
    const control = { ...changed.control, name: names.get(userId) || "Someone" };
    const from = changed.before && changed.before.userId !== userId ? ` from ${names.get(changed.before.userId) || "someone"}` : "";
    const posted = await messages.append(found.chatId, [line(found, `${control.name} took over the chat's computer${from}.`, control)], options);
    await tell(found, control, userId, options);
    return { messages: posted, control };
  }

  /**
   * The caller hands the bot's computer back to it, whoever had control. With nobody in control nothing changes:
   * `{ messages: [], control: null }`.
   */
  async function handBack(computerId, options) {
    const found = await placeOf(computerId, options);
    const userId = personOf(options);
    if (!(await records.control(found.computerId))) return { messages: [], control: null };
    const changed = await records.giveControl(found.computerId, null);
    if (!changed?.before) return { messages: [], control: null };
    const names = await chats.names([userId], options);
    const posted = await messages.append(found.chatId, [line(found, `${names.get(userId) || "Someone"} handed the chat's computer back.`, null)], options);
    await tell(found, null, userId, options);
    return { messages: posted, control: null };
  }

  /**
   * The person in control pastes `text` into the computer (D-282). Put into the page of its browser that has the focus
   * (`insert`), exactly: `{ inserted: true, messages }`, the chat's line. With another window in front nothing is done:
   * `{ inserted: false, messages: [] }`, and the page asks again with `typed` once it has what it will type itself,
   * which posts the line: `{ inserted: false, messages }`. The line says how many characters, never what. Refused to
   * anyone not in control, for no text, over PASTE_MOST (TYPED_MOST typed), and typed with what the keyboard can't type.
   */
  async function pasted(computerId, { text, typed = false } = {}, options) {
    const found = await placeOf(computerId, options);
    const userId = personOf(options);
    if (typeof text !== "string" || !text) throw new AppError(400, "There's nothing to paste.", { code: "computer_paste_empty" });
    const characters = [...text].length;
    const most = typed ? TYPED_MOST : PASTE_MOST;
    if (characters > most) {
      const where = typed ? " outside the computer's browser" : "";
      throw new AppError(400, `That's ${counted(characters)} characters; the most you can paste${where} is ${counted(most)}.`, {
        code: "computer_paste_too_long"
      });
    }
    if (typed && !TYPABLE.test(text)) {
      throw new AppError(400, "Some characters (accented letters, other alphabets, emoji) can only be pasted into the computer's browser.", {
        code: "computer_paste_untypable"
      });
    }
    const control = await records.control(found.computerId);
    if (control?.userId !== userId) {
      throw new AppError(409, "Only the person in control of the computer can paste into it. Take over first.", { code: "computer_not_in_control" });
    }
    if (!typed && !(await insert(found.computerId, text)).inserted) return { inserted: false, messages: [] };
    const names = await chats.names([userId], options);
    const what = characters === 1 ? "1 character" : `${counted(characters)} characters`;
    const posted = await messages.append(found.chatId, [line(found, `${names.get(userId) || "Someone"} pasted ${what} into the computer.`, control)], options);
    // Control didn't change: the chat's people and the person hear only of the line.
    const people = (await chats.people(found.chatId, options)).map((person) => String(person.user_id));
    await notices.publishEach("bots", [...new Set([...people, userId])], { type: "messages", chatId: found.chatId })
      .catch((error) => console.warn("Telling people of a paste's line failed; they see it on their next read.", error));
    return { inserted: !typed, messages: posted };
  }

  /**
   * Refused while a person has control of the computer: what the bot is told, naming them, for each thing it would do
   * on it (D16). Read by the computer's id alone, as the bot's calls are made.
   */
  async function heldOff(computerId) {
    const control = await records.control(String(computerId));
    if (!control) return;
    const names = await chats.names([control.userId], system()).catch(() => new Map());
    throw new AppError(409, `${names.get(control.userId) || "A person"} has control of this chat's computer. Wait until they hand it back.`, {
      code: "computer_person_in_control"
    });
  }

  /**
   * Something signed in on the computer (D14, D16): `kind` "site", "coding" or "sedna", `label` what the panel names.
   * Answers the computer's sign-ins, newest first. Its screens hear of it.
   */
  async function noteSignIn(computerId, { label, kind }) {
    if (!SIGN_IN_KINDS.has(kind) || !String(label ?? "").trim()) throw new TypeError("A sign-in has a label and a kind: site, coding or sedna.");
    const listed = await records.noteSignIn(String(computerId), { label: String(label).trim(), kind });
    await notices.publish("computer", String(computerId), {}).catch(() => {});
    return listed;
  }

  /** A fill that typed a password signed in to its site (the site it named, else the page's host). */
  async function filled(computerId, values, result) {
    if (!result?.filled?.includes("password")) return;
    await noteSignIn(computerId, { label: String(values?.site || "").trim() || hostOf(result.url) || "A website", kind: "site" });
  }

  /** The coding tools a coding answer shows signed in, each listed once. */
  async function coded(computerId, result) {
    const signedIn = (result?.tools ?? []).filter((tool) => tool.signedIn).map((tool) => tool.label);
    if (!signedIn.length) return;
    const listed = new Set((await records.signIns(String(computerId))).filter((one) => one.kind === "coding").map((one) => one.label));
    for (const label of signedIn.filter((one) => !listed.has(one))) await noteSignIn(computerId, { label, kind: "coding" });
  }

  return Object.freeze({
    placeOf,
    named,
    takeOver,
    handBack,
    pasted,
    heldOff,
    noteSignIn,
    filled,
    coded
  });
}
