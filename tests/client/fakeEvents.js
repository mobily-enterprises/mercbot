import { promiseSteps } from "./settle.js";

// A stand-in for the browser's EventSource, for the client tests of a page's news: each stream opened is kept in
// `FakeEvents.opened`, and `send(type, data)` delivers an event of `type` to every listener of it, as the browser does
// (JSKIT's openEventStream listens for "open" and "error" itself, beside the page's own), answering when they all have;
// `closed` says whether the page closed it, and `held()` how many listeners it still holds. A test stubs it in (vi.stubGlobal("EventSource", FakeEvents)) and empties `opened` itself.
export class FakeEvents {
  static opened = [];

  constructor(url) {
    this.url = url;
    this.handlers = new Map();
    this.closed = false;
    FakeEvents.opened.push(this);
  }

  addEventListener(type, handler) {
    this.handlers.set(type, [...(this.handlers.get(type) || []), handler]);
  }

  removeEventListener(type, handler) {
    this.handlers.set(type, (this.handlers.get(type) || []).filter((kept) => kept !== handler));
  }

  close() {
    this.closed = true;
  }

  held() {
    return [...this.handlers.values()].reduce((count, kept) => count + kept.length, 0);
  }

  send(type, data) {
    const event = { data: JSON.stringify(data) };
    return Promise.all((this.handlers.get(type) || []).map((handler) => handler(event)));
  }
}

/**
 * Waits for the streams a page just asked for to open: a stream (JSKIT's openEventStream) opens once its ticket is
 * answered, a few promises later (tests/client/streamTickets.js answers none at once).
 */
export const streamsOpened = promiseSteps;
