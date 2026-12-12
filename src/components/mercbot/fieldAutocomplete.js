/**
 * No form offers the browser's memory of what was typed elsewhere (the owner, 22 Nov: "Disable browser autocomplete ...
 * for EVERY FORM"): a text field or text area with no autocomplete of its own gets "off" as it's focused, before the
 * browser offers anything. A field that names its own (an email, a password, a one-time code) keeps it, so password
 * managers still fill sign-in. src/main.js turns it on for the page's whole life.
 * @param {EventTarget} page
 */
export function turnOffFieldAutocomplete(page) {
  // readable-check: allow released-listeners - shared resource: every form on the page, for its whole life
  page.addEventListener("focusin", (event) => {
    const field = event.target;
    if (field?.tagName !== "INPUT" && field?.tagName !== "TEXTAREA") return;
    if (!field.hasAttribute("autocomplete")) field.setAttribute("autocomplete", "off");
  }, true);
}
