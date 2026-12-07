import { ref } from "vue";
import { httpClient as client } from "../httpClient.js";

// The apps tour's two routes (D-278): whether it shows for the person ("welcome", once their welcome is over; "whats_new"
// for someone who had theirs before the tour came; null once seen), and that they've seen it, finished or skipped.
export const appsTourApi = {
  /** @returns {Promise<{ show: "welcome" | "whats_new" | null }>} */
  state: () => client.request("/api/tours/apps"),
  /** @returns {Promise<{ show: null }>} */
  seen: () => client.request("/api/tours/apps/seen", { method: "POST", body: {} })
};

// readable-check: allow module-state - shared resource: the page's asks to replay the apps tour, from the account menu to the tour in the shell
export const replays = ref(0);

/** The apps tour again, from Help (the account menu's Take the apps tour): the shell's tour runs it, telling no one. */
export function replayAppsTour() {
  replays.value += 1;
}
