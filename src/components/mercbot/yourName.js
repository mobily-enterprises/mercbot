// The person's own name, which their bots call them by and a home's welcome greets them by (D-304), as the screens that
// ask it (MercbotYourName.vue) check it.

/** The longest name JSKIT keeps for a person. */
export const PERSON_NAME_MAX = 120;

/**
 * Whether `user` (the signed-in user: displayName and email) is still named only what JSKIT made from their email, the
 * part before its @ ("pat.lee+home"): not a name to be greeted by.
 * @param {{ displayName?: string, email?: string } | null | undefined} user
 */
export function namedAfterEmail(user) {
  const email = String(user?.email || "");
  return Boolean(email) && String(user?.displayName || "").trim() === email.split("@")[0];
}

/** What stops `typed` being the person's name, said in place: "" when it may be saved. */
export function personNameProblem(typed) {
  const kept = String(typed || "").trim();
  if (!kept) return "Say what your bots should call you.";
  return kept.length > PERSON_NAME_MAX ? `Your name can be at most ${PERSON_NAME_MAX} characters.` : "";
}
