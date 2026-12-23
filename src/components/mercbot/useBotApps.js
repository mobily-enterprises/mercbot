import { ref } from "vue";
import { appsApi } from "../apps/appsApi.js";
import { saidByServer } from "./accountApi.js";

/**
 * The apps the bots being added work with, as Suggested bots (MercbotPlanReview.vue) and a ready-made set
 * (MercbotTeamScreen.vue) offer to set them up (teamChoice.js appOf): `apps` the home's app templates by key, when the
 * person may set them up (none otherwise); `problem` why they couldn't be read, said where a bot's offer would be, with
 * Try again ("" otherwise); `load` reads them, again too.
 */
export function useBotApps() {
  const apps = ref(new Map());
  const problem = ref("");
  async function load() {
    problem.value = "";
    try {
      const { templates = [], canManage } = await appsApi.templates();
      apps.value = canManage ? new Map(templates.map((app) => [app.key, app])) : new Map();
    } catch (error) {
      problem.value = saidByServer(error, "The app it works with couldn't be checked.");
    }
  }
  return { apps, problem, load };
}
