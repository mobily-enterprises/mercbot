import { nextTick, onBeforeUnmount, ref } from "vue";
import { accountApi, saidByServer } from "./accountApi.js";

// Show on a Vault item (D-263): anyone in the home sees one item's hidden values at a time, asked for when they press it
// and forgotten when they hide it, show another, leave the screen or after a minute. Nothing keeps them anywhere else.
// The values shown are marked `data-vault-shown` (MercbotVaultShown) and each item's Show `data-vault-show="<id>"`: when
// the minute ends with the keyboard's focus among the values (on a Copy), it goes back to the item's Show, rather than
// falling to the page with the buttons that go.

/** How long an item's values stay shown. */
export const SHOWN_FOR = 60 * 1000;

/** The kinds with hidden values: a login's password, a secret's value, a card's number. Contact info has none. */
export const HAS_HIDDEN = Object.freeze(new Set(["login", "secret", "card"]));

/**
 * @param {{ reveal?: (itemId: string) => Promise<{ values: Record<string, string> }> }} [options] how values are asked for
 */
export function useVaultReveal({ reveal = accountApi.revealVaultItem } = {}) {
  // The item shown and its values, the item being asked for, and the item whose asking failed with what to say.
  const shownId = ref("");
  const values = ref(null);
  const pending = ref("");
  const problem = ref({ id: "", text: "" });
  let timer = null;
  // The asking that counts: an answer to one the person moved on from is left unread.
  let asked = 0;

  function hide() {
    clearTimeout(timer);
    asked += 1;
    shownId.value = "";
    values.value = null;
    pending.value = "";
  }

  /** The minute's end: the values go, and a focus among them goes back to the item's Show. */
  async function expire(itemId) {
    const focused = document.activeElement;
    const focusAmong = Boolean(focused && focused.closest("[data-vault-shown]"));
    hide();
    if (!focusAmong) return;
    await nextTick();
    const showButton = document.querySelector(`[data-vault-show="${itemId}"]`);
    if (showButton) showButton.focus();
  }

  async function show(item) {
    hide();
    const ask = asked;
    pending.value = item.id;
    problem.value = { id: "", text: "" };
    try {
      const answer = await reveal(item.id);
      if (ask !== asked) return;
      values.value = answer.values;
      shownId.value = item.id;
      timer = setTimeout(() => expire(item.id), SHOWN_FOR);
    } catch (error) {
      if (ask === asked) problem.value = { id: item.id, text: saidByServer(error, "That couldn't be shown. Try again.") };
    } finally {
      if (ask === asked) pending.value = "";
    }
  }

  onBeforeUnmount(hide);
  return { shownId, values, pending, problem, show, hide };
}
