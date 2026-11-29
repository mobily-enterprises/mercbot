// A form's main action in a dialog that fills a phone's screen (D-167): Material 3's full-screen dialog has it in its
// top bar, beside Close and the title. Pure, for AppDialog and AppForm.

/**
 * The index of a form's main button: its primary one, else its first; none (-1) when it asks first (its confirm stays
 * where it asks) or the form has no buttons.
 * @param {any} form
 */
export function mainButtonIndex(form) {
  const buttons = Array.isArray(form?.buttons) ? form.buttons : [];
  const primary = buttons.findIndex((button) => button?.emphasis === "primary");
  const index = primary >= 0 ? primary : buttons.length ? 0 : -1;
  return index >= 0 && buttons[index]?.type === "button" && !buttons[index].confirm ? index : -1;
}
