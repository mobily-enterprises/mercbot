// A stand-in for the browser's EventSource, for the client tests of a page's news: each stream opened is kept in
// `FakeEvents.opened`, and `send(type, data)` delivers an event of `type` to its listener, as the server's would, with
// what that listener answers. A test stubs it in (vi.stubGlobal("EventSource", FakeEvents)) and empties `opened` itself.
export class FakeEvents {
  static opened = [];

  constructor(url) {
    this.url = url;
    this.handlers = new Map();
    FakeEvents.opened.push(this);
  }

  addEventListener(type, handler) {
    this.handlers.set(type, handler);
  }

  close() {}

  send(type, data) {
    return this.handlers.get(type)({ data: JSON.stringify(data) });
  }
}
