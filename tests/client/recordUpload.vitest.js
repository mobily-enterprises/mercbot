import { afterEach, describe, expect, it, vi } from "vitest";
import { appsApi } from "../../src/components/apps/appsApi.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// A record's file or picture going up (D-130): it goes to the record's field in the current home, and the record comes
// back. How an upload is refused, stopped for its size or cut off is uploadFile.js's, proved in uploadFile.vitest.js.
// The session's token is read with fetch; the file goes up through XMLHttpRequest, stood in for here: `reply(address)`
// is the server's answer, { status, text }.
const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });
const sent = [];
function stubBrowser(reply) {
  vi.stubGlobal("fetch", async () => answer(200, { csrfToken: "t" }));
  vi.stubGlobal("XMLHttpRequest", class {
    constructor() {
      this.upload = {};
    }
    open(method, address) {
      Object.assign(this, { method, address });
    }
    setRequestHeader() {}
    send() {
      sent.push([this.address, this.method]);
      const answered = reply(this.address);
      Object.assign(this, { status: answered.status, responseText: answered.text });
      this.onload();
    }
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  sent.length = 0;
});

describe("a record's file upload", () => {
  it("posts the file to the record's field, in the current home, and answers the record", async () => {
    setCurrentHome("rossi");
    stubBrowser(() => ({ status: 200, text: JSON.stringify({ record: { id: "5" } }) }));
    expect(await appsApi.attachFile("graphics", "5", "picture", new File(["x"], "p.png"))).toEqual({ id: "5" });
    expect(sent.at(-1)).toEqual(["/api/w/rossi/app-data/tables/graphics/records/5/files/picture", "POST"]);
  });
});
