import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A private skill's page in Connect apps and skills (usePrivateSkill.js, MercbotAppsModal.vue): its name, description
// and instructions save together, the list showing the skill as the server saved it; Delete asks once more on the same
// button; a refusal goes to the page's failure, the skill and the list as they were. The skill routes are stand-ins each
// test answers.
const routes = vi.hoisted(() => ({ calls: [], update: null, remove: null }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: {
    updateSkill: (skillId, changes) => {
      routes.calls.push(["update", skillId, changes]);
      return routes.update(skillId, changes);
    },
    deleteSkill: (skillId) => {
      routes.calls.push(["delete", skillId]);
      return routes.remove(skillId);
    }
  }
}));
const { usePrivateSkill } = await import("../../src/components/mercbot/usePrivateSkill.js");

const TRIP = { id: "4", name: "Trip planner", description: "Plans a trip", instructions: "Ask where, then when." };
const BILLS = { id: "5", name: "Bills", description: "Pays bills", instructions: "Check the due date." };

/** The modal's page: its skills, the page shown, what it toasts and what failed. */
function page() {
  const skills = ref([TRIP, BILLS]);
  const shown = ref("manage");
  const toasts = [];
  const failures = [];
  const mounted = bareMount({ setup: () => usePrivateSkill({ skills, page: shown, showToast: (text) => toasts.push(text), onFailure: (error) => failures.push(error) }), render: () => null });
  return { skills, shown, toasts, failures, state: mounted.setup, unmount: mounted.unmount };
}

beforeEach(() => {
  routes.calls = [];
});

describe("a private skill's page", () => {
  it("saves its three parts together, and the list shows the skill as the server saved it", async () => {
    routes.update = async (skillId, changes) => ({ skill: { id: skillId, ...changes, name: "Trip planner 2" } });
    const view = page();
    view.state.openSkill(TRIP);
    expect([view.shown.value, view.state.skillChanged]).toEqual(["skill", false]);
    view.state.skillDraft = { ...view.state.skillDraft, name: "Trip planner 2 ", instructions: "Ask where." };
    expect(view.state.skillChanged).toBe(true);
    await view.state.saveSkill();
    expect(routes.calls).toEqual([["update", "4", { name: "Trip planner 2 ", description: "Plans a trip", instructions: "Ask where." }]]);
    expect(view.skills.value).toEqual([{ id: "4", name: "Trip planner 2", description: "Plans a trip", instructions: "Ask where." }, BILLS]);
    expect([view.toasts, view.failures]).toEqual([["Skill saved."], []]);
    view.unmount();
  });

  it("keeps the skill and the list as they were when a save is refused, and says why on the page", async () => {
    const refusal = Object.assign(new Error("Give the skill a name."), { status: 422, code: "integrations_skill_invalid" });
    routes.update = async () => { throw refusal; };
    const view = page();
    view.state.openSkill(TRIP);
    view.state.skillDraft = { ...view.state.skillDraft, name: "" };
    await view.state.saveSkill();
    expect([view.skills.value, view.state.skill, view.state.skillDraft.name]).toEqual([[TRIP, BILLS], TRIP, ""]);
    expect([view.toasts, view.failures]).toEqual([[], [refusal]]);
    view.unmount();
  });

  it("asks once more on Delete, then deletes it and goes back to the list", async () => {
    routes.remove = async () => ({});
    const view = page();
    view.state.openSkill(TRIP);
    await view.state.deleteSkill();
    expect([routes.calls, view.state.confirmingDelete, view.shown.value]).toEqual([[], true, "skill"]);
    await view.state.deleteSkill();
    expect([routes.calls, view.skills.value, view.shown.value]).toEqual([[["delete", "4"]], [BILLS], "manage"]);
    view.unmount();
  });

  it("asks again after opening another skill, so one Delete never deletes it", async () => {
    routes.remove = async () => ({});
    const view = page();
    view.state.openSkill(TRIP);
    await view.state.deleteSkill();
    view.state.openSkill(BILLS);
    await view.state.deleteSkill();
    expect([routes.calls, view.state.confirmingDelete, view.skills.value]).toEqual([[], true, [TRIP, BILLS]]);
    view.unmount();
  });
});
