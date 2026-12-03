import { describe, expect, it, vi } from "vitest";
import { botsApi } from "../../src/components/mercbot/botsApi.js";
import { peopleApi } from "../../src/components/mercbot/homesApi.js";
import { useTeam } from "../../src/components/mercbot/useTeam.js";

// The home's bots and people as the shell keeps them (useTeam.js): news can start a read while another is under way,
// and the answers can come back in either order. Only the read begun last is applied, so an older answer never drops a
// bot or person a newer one has.

vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { list: vi.fn() } }));
vi.mock("../../src/components/mercbot/homesApi.js", () => ({ peopleApi: { members: vi.fn() }, roleLabel: (role) => role }));

/** An answer the test lets go of when it says. */
function held() {
  let release;
  const answer = new Promise((resolve) => { release = resolve; });
  return { answer, release };
}

describe("the team's reads", () => {
  it("applies the answer of the read begun last, whichever answers first", async () => {
    const team = useTeam({ homeSlug: () => "casa", reportFailure: vi.fn() });
    const [olderBots, newerBots, olderPeople, newerPeople] = [held(), held(), held(), held()];
    botsApi.list.mockReturnValueOnce(olderBots.answer).mockReturnValueOnce(newerBots.answer);
    peopleApi.members.mockReturnValueOnce(olderPeople.answer).mockReturnValueOnce(newerPeople.answer);
    const reads = [team.loadBots(), team.loadBots(), team.loadPeople(), team.loadPeople()];
    newerBots.release({ bots: [{ id: "1", name: "Mercbot" }, { id: "2", name: "Chef" }] });
    newerPeople.release([{ userId: 1, displayName: "Anna Rossi" }, { userId: 2, displayName: "Ben Neri" }]);
    olderBots.release({ bots: [{ id: "1", name: "Mercbot" }] });
    olderPeople.release([{ userId: 1, displayName: "Anna Rossi" }]);
    await Promise.all(reads);
    expect(team.bots.value.map((bot) => bot.name)).toEqual(["Mercbot", "Chef"]);
    expect(team.people.value.map((person) => person.name)).toEqual(["Anna Rossi", "Ben Neri"]);
  });
});

describe("news of many bots at once", () => {
  /** How many times news of `count` bots, all heard while the first read is on its way, reads the bots' list. */
  async function readsFor(count) {
    botsApi.list.mockReset();
    const first = held();
    botsApi.list.mockReturnValueOnce(first.answer).mockResolvedValue({ bots: [{ id: "1", name: "Mercbot" }, { id: "2", name: "Chef" }] });
    const team = useTeam({ homeSlug: () => "casa", reportFailure: vi.fn() });
    const reads = Array.from({ length: count }, () => team.loadBots());
    first.release({ bots: [{ id: "1", name: "Mercbot" }] });
    await Promise.all(reads);
    return { reads: botsApi.list.mock.calls.length, names: team.bots.value.map((bot) => bot.name) };
  }

  it("reads the bots' list twice for eight bots' news, as for two, and shows the list read after the last news", async () => {
    expect(await readsFor(2)).toEqual({ reads: 2, names: ["Mercbot", "Chef"] });
    expect(await readsFor(8)).toEqual({ reads: 2, names: ["Mercbot", "Chef"] });
  });
});

// Opening offline fails both reads at once: the person is told once, not once a list.
describe("the team's reads failing", () => {
  it("says once that the home's people and bots didn't load when both reads fail, with the failure as its cause", async () => {
    const reportFailure = vi.fn();
    const team = useTeam({ homeSlug: () => "casa", reportFailure });
    const offline = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
    botsApi.list.mockReset().mockRejectedValueOnce(offline);
    peopleApi.members.mockReset().mockRejectedValueOnce(offline);
    await team.load();
    expect(reportFailure.mock.calls).toEqual([["Your home's people and bots didn't load. Try again in a moment.", offline]]);
    expect(team.failed.value).toBe(true);
  });
});
