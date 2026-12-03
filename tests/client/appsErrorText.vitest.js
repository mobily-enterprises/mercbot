import { describe, expect, it, vi } from "vitest";

// What an Apps screen says when a request failed (errorText, appsApi.js): the server's own words when it refused with
// some; the screen's own sentence when all there is is the transport's wording (a lost connection, a request past its
// deadline, a bare status) or a hidden server failure, never "Network request failed." or "Request failed with status
// 502.". A failure of the page's own making keeps its own words when they're a plain Error written for the person.
vi.mock("@/components/mercbot/homeApi.js", () => ({ homePath: (path) => path, requestInHome: async () => ({}) }));
const { errorText } = await import("../../src/components/apps/appsApi.js");
const { buildHttpError, buildNetworkError } = await import("@jskit-ai/http-runtime/client");

const FALLBACK = "The tables couldn't load. Try again.";
const answered = (status, body) => buildHttpError({ status }, body);

describe("what an Apps screen says when a request failed", () => {
  it("says the server's own words when it refused with some", () => {
    expect(errorText(answered(409, { error: "That name is taken. Choose another.", code: "apps_name_taken" }), FALLBACK)).toBe("That name is taken. Choose another.");
  });

  it("says its own sentence when the connection was lost", () => {
    expect(errorText(buildNetworkError(new TypeError("Failed to fetch")), FALLBACK)).toBe(FALLBACK);
  });

  it("says its own sentence when the server answered only a status", () => {
    expect(errorText(answered(502, {}), FALLBACK)).toBe(FALLBACK);
  });

  it("says its own sentence when the server hid its failure", () => {
    expect(errorText(answered(500, { error: "Internal server error." }), FALLBACK)).toBe(FALLBACK);
  });

  it("says its own sentence when a read passed its deadline", () => {
    expect(errorText(Object.assign(new Error("signal timed out"), { name: "TimeoutError" }), FALLBACK)).toBe(FALLBACK);
  });

  it("says its own sentence for a fault in the page, never its programmer's words", () => {
    expect(errorText(new TypeError("Cannot read properties of undefined (reading 'id')"), FALLBACK)).toBe(FALLBACK);
  });

  it("keeps the words of a failure the page wrote for the person", () => {
    expect(errorText(new Error("That file didn't upload: the connection was lost. Check it and try again."), FALLBACK))
      .toBe("That file didn't upload: the connection was lost. Check it and try again.");
  });
});
