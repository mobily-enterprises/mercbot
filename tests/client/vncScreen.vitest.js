import { beforeEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// A chat's computer's screen (MercbotVncScreen.vue): the frame a view gives the chat's one live picture
// (sharedScreen.js, whose connecting, waits and refusals sharedComputerScreen.vitest.js and vncScreenWaits.vitest.js
// prove). It says what the picture is doing while it doesn't show here: starting, refused, failed, or shown in another
// view. The picture is a stand-in the test sets.
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/mercbot/sharedScreen.js", () => import("./sharedScreenDouble.js"));
const { resetShownScreen } = await import("./sharedScreenDouble.js");
const { default: MercbotVncScreen } = await import("../../src/components/mercbot/MercbotVncScreen.vue");

const shown = async (props, picture) => {
  resetShownScreen(picture);
  return (await rendered(MercbotVncScreen, { chatId: "9", ...props })).text;
};

beforeEach(() => resetShownScreen());

// A computer that didn't start (the person, 28 Nov: "Starting the desktop…" stayed up through a failure) says why, with
// Retry, which asks the live view for another start, and Report a problem (D-280); one still starting says so.
describe("a computer's screen while it starts", () => {
  it("says why it didn't start, with Retry and Report a problem", async () => {
    expect(await shown({ problem: "The bot's browser didn't start." })).toBe(
      "The computer didn't start. The bot's browser didn't start. Retry Report a problem"
    );
  });

  it("says it's waking while it starts and its server hasn't said its phase yet", async () => {
    expect(await shown({}, { heard: true })).toBe("Waking the computer…");
  });

  it("says it's connecting to the computer, never that it's starting, until anything has said its state", async () => {
    expect(await shown({}, { heard: false })).toBe("Connecting to this chat's computer…");
  });
});

// Quality pass: a screen the server refused to open (its ticket refused) says the server's words at once, with Try
// again; only a screen nothing answered for is "Couldn't reach the screen.", after its tries.
describe("a computer's screen the server refused", () => {
  it("says the server's refusal, with Try again", async () => {
    expect(await shown({}, { state: "awake", failed: true, refusal: "Only people in this chat can see its computer." }))
      .toBe("Only people in this chat can see its computer. Try again");
  });

  it("says it couldn't reach the screen when it failed out of sight, never the server's hidden words", async () => {
    expect(await shown({}, { state: "awake", failed: true })).toBe("Couldn't reach the screen. Try again");
  });
});

// One live picture per chat (plan item 11): a frame whose picture another view has says where it is.
describe("a computer's screen whose picture another view shows", () => {
  it("says it's on the big screen while the big view has it", async () => {
    expect(await shown({ inline: true }, { state: "awake", heard: true, connected: true, here: false, shownIn: "full" })).toBe("On the big screen");
  });

  it("says it's in the small view while the small view has it", async () => {
    expect(await shown({}, { state: "awake", heard: true, connected: true, here: false, shownIn: "small" })).toBe("In the small view");
  });

  it("says it's in the chat while a working screen or Your turn card there has it", async () => {
    expect(await shown({ inline: true }, { state: "awake", heard: true, connected: true, here: false, shownIn: "inline" })).toBe("In the chat");
  });

  it("says nothing over its own picture", async () => {
    expect(await shown({}, { state: "awake", heard: true, connected: true, here: true, shownIn: "full" })).toBe("");
  });
});
