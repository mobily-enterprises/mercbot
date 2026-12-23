import { describe, expect, it } from "vitest";
import { namedAfterEmail, personNameProblem } from "../../src/components/mercbot/yourName.js";

// The person's own name (D-304), as the screens that ask it check it (yourName.js): at most 120 characters once trimmed,
// and a name that is only the part of their email before its @, as JSKIT makes one, still to be asked.

describe("a name typed as the person's own", () => {
  it("may be 120 characters, spaces around it left out", () => {
    expect(personNameProblem(`  ${"a".repeat(120)}  `)).toBe("");
  });

  it("is refused past 120 characters, in place", () => {
    expect(personNameProblem("a".repeat(121))).toBe("Your name can be at most 120 characters.");
  });
});

describe("whether the person is still named after their email", () => {
  it("is so when their name is the part of the email before its @, spaces around it left out", () => {
    expect(namedAfterEmail({ displayName: " pat.lee+home ", email: "pat.lee+home@example.test" })).toBe(true);
  });

  it("isn't once they have a name of their own", () => {
    expect(namedAfterEmail({ displayName: "Pat Lee", email: "pat.lee+home@example.test" })).toBe(false);
  });

  it("isn't for someone with no email", () => {
    expect([namedAfterEmail({ displayName: "", email: "" }), namedAfterEmail(null)]).toEqual([false, false]);
  });
});
