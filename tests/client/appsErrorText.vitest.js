import { describe, expect, it, vi } from "vitest";

// What an Apps screen says when a request failed (errorText, appsApi.js), by the rule every screen shares (accountApi.js
// saidByServer): the server's own words when it refused with some; the screen's own sentence and that Mercbot couldn't
// be reached when no answer came (a lost connection, a request past its deadline); the screen's own sentence and that it
// went wrong on Mercbot's side for a bare status, a hidden server failure or a failure on the server's side Mercbot
// didn't name with a code of its own (a proxy's or a crashed service's words); the screen's own sentence alone for an
// error no server answered; never "Network request failed." or "Request failed with status 502.".
vi.mock("@/components/mercbot/homeApi.js", () => ({ homePath: (path) => path, requestInHome: async () => ({}) }));
const { errorText } = await import("../../src/components/apps/appsApi.js");
const { saidByServer } = await import("../../src/components/mercbot/accountApi.js");
const { buildHttpError, buildNetworkError } = await import("@jskit-ai/http-runtime/client");

const FALLBACK = "The tables couldn't load. Try again.";
const UNREACHED = "The tables couldn't load. Couldn't reach Mercbot. Check your connection and try again.";
const THEIR_SIDE = "The tables couldn't load. Something went wrong on Mercbot's side. Try again.";
const answered = (status, body) => buildHttpError({ status }, body);

describe("what an Apps screen says when a request failed", () => {
  it("says the server's own words when it refused with some", () => {
    expect(errorText(answered(409, { error: "That name is taken. Choose another.", code: "apps_name_taken" }), FALLBACK)).toBe("That name is taken. Choose another.");
  });

  it("says its own sentence and that Mercbot couldn't be reached when the connection was lost", () => {
    expect(errorText(buildNetworkError(new TypeError("Failed to fetch")), FALLBACK)).toBe(UNREACHED);
  });

  it("says its own sentence and that it went wrong on Mercbot's side when the server answered only a status", () => {
    expect(errorText(answered(502, {}), FALLBACK)).toBe(THEIR_SIDE);
  });

  it("says its own sentence and that it went wrong on Mercbot's side when the server hid its failure", () => {
    expect(errorText(answered(500, { error: "Internal server error." }), FALLBACK)).toBe(THEIR_SIDE);
  });

  it("says its own sentence and that Mercbot couldn't be reached when a read passed its deadline", () => {
    expect(errorText(Object.assign(new Error("signal timed out"), { name: "TimeoutError" }), FALLBACK)).toBe(UNREACHED);
  });

  it("says its own sentence for a fault in the page, never its programmer's words", () => {
    expect(errorText(new TypeError("Cannot read properties of undefined (reading 'id')"), FALLBACK)).toBe(FALLBACK);
  });

  it("says the server's own words for a failure on its side Mercbot named with a code", () => {
    expect(errorText(answered(503, { error: "No computer can start right now. Try again in a minute.", code: "computer_unavailable" }), FALLBACK))
      .toBe("No computer can start right now. Try again in a minute.");
  });

  it("says its own sentence and whose side it was for a failure on the server's side Mercbot didn't name, never its internals", () => {
    expect(errorText(answered(502, { error: "upstream connect error or disconnect/reset before headers" }), FALLBACK)).toBe(THEIR_SIDE);
  });

  it("says its own sentence for an error no server answered", () => {
    expect(errorText(new Error("That file didn't upload: the connection was lost. Check it and try again."), FALLBACK)).toBe(FALLBACK);
  });

  it("says what every other screen says for the same failure", () => {
    const failures = [
      answered(409, { error: "That name is taken. Choose another.", code: "apps_name_taken" }),
      answered(503, { error: "No computer can start right now. Try again in a minute.", code: "computer_unavailable" }),
      answered(502, { error: "upstream connect error or disconnect/reset before headers" }),
      answered(500, { error: "Internal server error." }),
      answered(500, { error: "Internal server error.", code: "internal_server_error", details: { ref: "A7K2" } }),
      answered(502, {}),
      buildNetworkError(new TypeError("Failed to fetch")),
      new Error("Couldn't copy."),
      undefined
    ];
    expect(failures.map((failure) => errorText(failure, FALLBACK))).toEqual(failures.map((failure) => saidByServer(failure, FALLBACK)));
  });
});
