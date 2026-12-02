import { expect, it } from "vitest";

// The client tests' setup refuses outside hosts (tests/client/networkGuard.js): a test that reaches a real service
// fails, naming the host, rather than costing money or changing real data.
it("a client test's request to an outside host is refused, naming the host, before it leaves the machine", async () => {
  const answer = await fetch("https://example.com/").then(() => "reached", (error) => `${error.cause?.code}: ${error.cause?.message}`);
  expect(answer).toBe(
    "JSKIT_TEST_NETWORK_REFUSED: vitest refused a connection to example.com:443: tests never reach an outside service. Stub it at the seam " +
      "the app already uses (an injected client or provider double, a test-only env value pointing at a local fake); a test file that must " +
      "reach it says why on its first line: `// jskit-test: network - <reason>`. Tests reach only loopback, unix sockets and the database " +
      "host (DB_HOST, DATABASE_URL)."
  );
});
