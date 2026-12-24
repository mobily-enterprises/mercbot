import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { CHAT_ARCHIVED } from "@local/files/chat-archived";
import { appFor } from "@local/files/office-apps";
import { managesHome } from "@local/account/manages-home";
import { streamPlaces } from "@local/account/stream-places";
import { checkRouteVisibility } from "@jskit-ai/kernel/shared/support/visibility";

const ID = /^\d+$/u;
// The computers Settings → Reset starts fresh together: a person alone in dozens of chats doesn't start dozens of
// computers' work on the servers at once.
const RESETS_AT_ONCE = 3;
/** The most computer streams one person keeps open in a home on one server: one a page showing a computer. */
const STREAMS_MOST = 8;

/**
 * Routes for the chats' computers, one per chat (D-197): /chats/:chatId/computer… is that chat's computer, watched by
 * anyone who can open the chat, and taken over, pasted into or given a file only by one of its people (seatedPlaceOf); a
 * chat they can't open is a 404. Any server can answer them; computers.js finds the server running the computer (D-15).
 * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} http
 * @param {object} capabilities
 * @param {import("./types.js").Computer} capabilities.computer
 * @param {import("@local/files/server/types").Files} capabilities.files
 * @param {{ directory: object, chats: object }} capabilities.records mercbot.bots.records: the bots and chats the caller
 *   may read
 * @param {Set<import("node:http").ServerResponse>} capabilities.streams The live streams open, which
 *   close first when this server shuts down.
 * @param {import("@local/account/server/types").Meter} capabilities.meter for whether the home is paused (D-73)
 */
export function registerRoutes(http, { computer, files, records, streams, meter }) {
  const router = http.router;
  const { directory, chats } = records;
  // Routes for things a home owns (D-36) live under /api/w/:workspaceSlug/…; JSKIT checks the
  // person belongs to that home and fills request.workspace before the handler runs.
  const home = Object.freeze({ auth: "required", contextPolicy: "required", visibility: checkRouteVisibility("workspace_user") });
  const base = "/api/w/:workspaceSlug/chats/:chatId";

  /**
   * The computer a request is about: the chat in the address's, as the caller may read it (records.directory.computerOf's
   * ComputerPlace), or a 404 sent and null.
   */
  async function placeOf(request, reply) {
    const chatId = String(request.params.chatId);
    const found = ID.test(chatId) ? await directory.computerOf(chatId, await request.callOptions()) : null;
    if (found) return found;
    reply.code(404).send({ error: "That computer isn't here.", code: "computer_not_found" });
    return null;
  }

  async function computerOf(request, reply) {
    return (await placeOf(request, reply))?.computerId ?? null;
  }

  /** A refusal the computer answered (AppError) as the route's answer; anything else goes on. */
  async function answered(reply, work) {
    try {
      reply.send(await work());
    } catch (error) {
      if (!error?.statusCode || error.statusCode >= 500) throw error;
      reply.code(error.statusCode).send({ error: error.message, code: error.code, params: error.params });
    }
  }

  /**
   * An archived chat is read-only (D-101), its computer too: it isn't woken, taken over, reset or given a file, and the
   * answer says why; it can still be watched, and handed back. Answers whether it refused.
   */
  function refusedWhileArchived(found, reply) {
    if (!found?.archived) return false;
    reply.code(CHAT_ARCHIVED.status).send({ error: CHAT_ARCHIVED.message, code: CHAT_ARCHIVED.code });
    return true;
  }

  /**
   * A paused home wakes no computer (D-73): the answer says why. One already awake stays as it is, for the work running
   * on it.
   */
  async function refusedWhilePaused(request, reply, computerId) {
    const paused = await meter.pausedMessage(request.workspace.id);
    if (!paused || (await computer.status(computerId))?.state === "awake") return false;
    reply.code(402).send({ error: paused, code: "work_paused" });
    return true;
  }

  /**
   * The computer a request would wake or use (placeOf), or null with the refusal sent: a 404, an archived chat, or a
   * paused home while it's asleep.
   */
  async function usablePlaceOf(request, reply) {
    const found = await placeOf(request, reply);
    if (!found || refusedWhileArchived(found, reply) || (await refusedWhilePaused(request, reply, found.computerId))) return null;
    return found;
  }

  /**
   * usablePlaceOf, for what changes what is on the computer (taking it over, pasting, opening a file on it): only by one
   * of its chat's people (D-74 amended 2026-12-23), so someone reading a public room without joining it is refused 403
   * bots_chat_join_first, as writing in it is.
   */
  async function seatedPlaceOf(request, reply) {
    const found = await usablePlaceOf(request, reply);
    return found && (await seated(request, reply, found)) ? found : null;
  }

  /** Whether the caller is one of `found`'s chat's people, or `also` holds; else false with the 403 join first sent. */
  async function seated(request, reply, found, also = async () => false) {
    if ((await chats.isPerson(found.chatId, String(request.user.id), await request.callOptions())) || (await also())) return true;
    reply.code(403).send({ error: "Join this room to use its computer.", code: "bots_chat_join_first" });
    return false;
  }

  // Each person's computer streams open on this server: a few (one a page), and one past STREAMS_MOST is refused until
  // one of theirs closes.
  const streamPlace = streamPlaces(STREAMS_MOST);

  router.register("GET", `${base}/computer`, home, async function computerStatus(request, reply) {
    const computerId = await computerOf(request, reply);
    if (computerId) reply.send(await computer.status(computerId));
  });

  // `{ auto: true }` is a screen's own wake (showing the computer, or after it stopped while shown): a computer a person
  // turned off isn't woken by it, and the answer says it's off. A person's Turn on wakes it, its mark cleared.
  router.register("POST", `${base}/computer/wake`, home, async function wakeComputer(request, reply) {
    const found = await usablePlaceOf(request, reply);
    const computerId = found?.computerId;
    if (!computerId) return;
    const before = await computer.status(computerId);
    if (before.off) {
      if (request.body?.auto === true) {
        reply.send(before);
        return;
      }
      await computer.markOff(computerId, null);
    }
    computer.wake(computerId).catch((error) => {
      // A start already under way on another server (D-280) is the one the screen shows.
      if (error?.code !== "computer_starting") console.warn("Waking a computer failed; its screen shows it asleep.", error);
    });
    reply.send(await computer.status(computerId));
  });

  // A person turns the computer off (D-197: anyone who can open its chat, as anyone can wake it): it goes to sleep, and
  // is marked turned off by them, so nothing wakes it by itself until someone turns it on or its bot works on it.
  // Refused while someone else is using it. Answers its status.
  router.register("POST", `${base}/computer/sleep`, home, async function sleepComputer(request, reply) {
    const computerId = await computerOf(request, reply);
    if (!computerId) return;
    const userId = String(request.user.id);
    const now = await computer.status(computerId);
    if (now.control && now.control.userId !== userId) {
      reply.code(409).send({ error: `${now.control.name || "Someone"} is using the computer. Wait until they hand it back.`, code: "computer_driven" });
      return;
    }
    // Marked first, so a screen that sees it go to sleep doesn't wake it again; a sleep that failed leaves it unmarked.
    await computer.markOff(computerId, userId);
    if (now.state !== "asleep") {
      await computer.sleep(computerId).catch(async (error) => {
        await computer.markOff(computerId, null).catch(() => {});
        throw error;
      });
    }
    reply.send(await computer.status(computerId));
  });

  // A person's Retry of the computer's start `start` (D-280), under way past its time or failed: taken once whichever
  // server is asked and however many pages ask, then started again where the computer runs. Answers its status.
  router.register("POST", `${base}/computer/retry`, home, async function retryComputer(request, reply) {
    const found = await usablePlaceOf(request, reply);
    const computerId = found?.computerId;
    if (!computerId) return;
    await answered(reply, () => computer.retry(computerId, String(request.body?.start ?? "")));
  });

  // A one-time ticket for the VNC socket (D-13); the computer must be awake. It drives the computer only for the person
  // in control of it, in a chat that isn't archived (D16, D-101); everyone else watches.
  router.register("POST", `${base}/computer/ticket`, home, async function screenTicket(request, reply) {
    const computerId = await computerOf(request, reply);
    if (!computerId) return;
    if ((await computer.status(computerId)).state !== "awake") {
      reply.code(409).send({ error: "The computer is asleep. Wake it to see its screen.", code: "computer_asleep" });
      return;
    }
    reply.send({ ticket: await computer.issueTicket(computerId, String(request.user.id)) });
  });

  // One of the computer's files opened in its app on its desktop (D-23), for the person to work on in the live view.
  router.register("POST", `${base}/computer/open`, home, async function openFile(request, reply) {
    const found = await seatedPlaceOf(request, reply);
    const computerId = found?.computerId;
    if (!computerId) return;
    const virtualPath = String(request.body?.path || "");
    try {
      // The file is one of the computer's folders: its chat's, or the home's (R6).
      const place = files.store.placeFor({ homeId: found.workspaceId, chatId: found.chatId, chatKind: found.chatKind });
      await files.store.existingFile(place, virtualPath);
    } catch (error) {
      reply.code(error.statusCode || 400).send({ error: error.message, code: error.code, params: error.params });
      return;
    }
    if (!appFor(virtualPath)) {
      reply.code(415).send({ error: "There's no app on the computer for this kind of file.", code: "computer_open_unsupported" });
      return;
    }
    try {
      reply.send(await computer.open(computerId, virtualPath));
    } catch (error) {
      // A refusal keeps its own status and code (a missing app's is computer_open_failed too, computers.js).
      if (error instanceof AppError) {
        reply.code(error.statusCode).send({ error: error.message, code: error.code, params: error.params });
        return;
      }
      // Anything else says which step failed, the computer's start or its app's, so the person knows what Try again
      // retries; what went wrong, which may name the server's own folders, goes to the log.
      const awake = (await computer.status(computerId).catch(() => null))?.state === "awake";
      const step = awake ? "The app didn't start." : "The computer didn't start.";
      console.warn(`Opening ${virtualPath} on computer ${computerId} failed: ${step}`, error);
      reply.code(503).send({ error: step, code: "computer_open_failed" });
    }
  });

  // Taking over the computer (D16), by one of the chat's people (seatedPlaceOf), and handing it back, by one of them or
  // whoever has control (D-74 amended again 2026-12-23), in an archived chat too. Each posts its line in the chat and
  // answers it with who has control now: { messages, control }.
  router.register("POST", `${base}/computer/take-over`, home, async function takeOver(request, reply) {
    const found = await seatedPlaceOf(request, reply);
    const computerId = found?.computerId;
    if (!computerId) return;
    await answered(reply, async () => computer.takeOver(computerId, await request.callOptions()));
  });
  router.register("POST", `${base}/computer/hand-back`, home, async function handBack(request, reply) {
    const found = await placeOf(request, reply);
    const inControl = async () => (await computer.status(found.computerId))?.control?.userId === String(request.user.id);
    if (!found || !(await seated(request, reply, found, inControl))) return;
    await answered(reply, async () => computer.handBack(found.computerId, await request.callOptions()));
  });

  // The person in control pastes text into the computer (D-282): `{ text }` goes into its browser's page that has the
  // focus, exactly; with another window in front the page types it, asking again with `{ text, typed: true }` and only
  // what the keyboard types. Answers { inserted, messages }: the chat's line, which says how many characters, never what.
  router.register("POST", `${base}/computer/paste`, home, async function paste(request, reply) {
    const found = await seatedPlaceOf(request, reply);
    const computerId = found?.computerId;
    if (!computerId) return;
    const { text, typed } = request.body ?? {};
    await answered(reply, async () => computer.pasted(computerId, { text, typed: typed === true }, await request.callOptions()));
  });

  // A chat's computer starts afresh, its saved browser and sign-ins gone, which everyone who can open the chat uses: so
  // only by the person who started the chat (a direct chat's person) or the home's owners and admins, as they manage it.
  router.register("POST", `${base}/computer/reset`, home, async function resetComputer(request, reply) {
    const found = await placeOf(request, reply);
    const computerId = found?.computerId;
    if (!computerId || refusedWhileArchived(found, reply)) return;
    const chat = await chats.get(found.chatId, await request.callOptions());
    const starter = chat.direct_user_id ?? chat.made_by;
    if (!(starter != null && String(starter) === String(request.user.id)) && !managesHome(request)) {
      reply.code(403).send({
        error: "Only the person who started this chat and the home's owners and admins can reset its computer.",
        code: "computer_reset_forbidden"
      });
      return;
    }
    await computer.reset(computerId);
    reply.send(await computer.status(computerId));
  });

  // Settings → Reset: the computers of the chats the person is alone in start fresh, those there are (a chat whose
  // computer never ran has nothing to reset); a chat with other people keeps its computer, which is theirs too (D14).
  // An archived chat's is read-only (D-101). One read of those chats however many the person has, then which have a
  // computer; those start fresh a few at a time.
  router.register("POST", "/api/w/:workspaceSlug/computers/reset", home, async function resetComputers(request, reply) {
    const alone = await chats.aloneIn(await request.callOptions());
    const there = await computer.existing(alone);
    const toReset = alone.filter((id) => there.has(id));
    let failed = 0;
    for (let start = 0; start < toReset.length; start += RESETS_AT_ONCE) {
      const results = await Promise.allSettled(toReset.slice(start, start + RESETS_AT_ONCE).map((id) => computer.reset(id)));
      failed += results.filter((result) => result.status === "rejected").length;
    }
    if (failed) {
      reply.code(502).send({ error: `${failed} of ${toReset.length} computers couldn't be reset. Try again.`, code: "computer_reset_failed" });
      return;
    }
    reply.send({ reset: toReset.length });
  });

  // The computer's state and address as server-sent events; the screen itself is VNC.
  router.register("GET", `${base}/computer/stream`, home, async function streamComputer(request, reply) {
    const computerId = await computerOf(request, reply);
    if (!computerId) return;
    const release = streamPlace(`${request.workspace.id}:${request.user.id}`);
    if (!release) {
      reply.code(429).send({
        error: `You have ${STREAMS_MOST} computers' screens open in this home: close one, then reload this page.`,
        code: "computer_streams_too_many"
      });
      return;
    }
    let unsubscribe = () => {};
    let keepAlive = null;
    const stop = () => {
      clearInterval(keepAlive);
      unsubscribe();
      streams.delete(reply.raw);
      release();
    };
    const send = (event, data) => reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    // A stream that fails as it starts (its page already gone) gives its place back and holds nothing.
    try {
      reply.hijack();
      reply.raw.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no"
      });
      unsubscribe = computer.subscribe(computerId, send);
      keepAlive = setInterval(() => reply.raw.write(": keep-alive\n\n"), 20000);
      streams.add(reply.raw);
    } catch (error) {
      stop();
      throw error;
    }
    // A page that went while the request was checked has already closed, so the stream stops at once.
    if (request.raw.destroyed) stop();
    else request.raw.on("close", stop);
  });

  router.register("GET", `${base}/computer/screenshots/:name`, home, async function screenshotFile(request, reply) {
    const computerId = await computerOf(request, reply);
    if (!computerId) return;
    const data = await computer.screenshotData(computerId, request.params.name);
    if (!data) {
      reply.code(404).send({ error: "That screenshot isn't there any more.", code: "computer_screenshot_not_found" });
      return;
    }
    reply.header("content-type", "image/jpeg").header("cache-control", "private, max-age=86400").send(data);
  });

  // Another Mercbot server passing work to the computer this one runs (D-15). It's signed with
  // the shared secret instead of a person's session.
  router.register("POST", "/api/internal/computer", { auth: "public", csrfProtection: false }, async function passedWork(request, reply) {
    try {
      reply.send({ result: (await computer.answer(request.headers, request.body)) ?? null });
    } catch (error) {
      // A refusal goes back with its status, code and params, so the server that asked refuses the same way (computers.js).
      const refusal = error instanceof AppError ? { code: error.code, params: error.params } : {};
      reply.code(error.statusCode || 500).send({ error: error.message, ...refusal });
    }
  });
}
