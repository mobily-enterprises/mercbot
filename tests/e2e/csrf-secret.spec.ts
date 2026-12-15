import { expect, test } from "./harness";

// Every test's context holds its CSRF secret before its page or the test asks for a token (harness.ts, context): two
// first reads of /api/session at once, the page's own as it opens and the test's (homeApi), would each make a secret,
// and the answer that came last would leave the other's token refused ("Invalid csrf token", 15 Dec 2026).
test("a test's context holds its CSRF secret before the page or the test asks for a token", async ({ context }) => {
  expect((await context.cookies()).map(({ name }) => name).filter((name) => /_csrf$/u.test(name))).toHaveLength(1);
});
