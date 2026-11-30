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

/** A form of at most this many fields is short: a basic dialog even on a phone. */
export const SHORT_FORM_FIELDS = 2;
const FILE_TYPES = new Set(["file", "image"]);

/**
 * Whether a dialog's content is a long or complex form, which Material 3 gives the whole of a phone's screen (D-170
 * amended): a form of more than two fields, one with a file or picture field, or line items. Anything shorter is the
 * basic dialog there too, with Cancel and its main action at its foot.
 * @param {any[]} content The dialog's parts.
 * @param {(form: any) => ({ fields: { key: string, type: string }[] } | null)} tableOf The table a form shows.
 */
export function longForm(content, tableOf) {
  const parts = Array.isArray(content) ? content : [];
  if (parts.some((part) => part?.type === "lines")) return true;
  return parts.filter((part) => part?.type === "form").some((form) => {
    const listed = (Array.isArray(form.fields) ? form.fields : []).map((entry) => (typeof entry === "string" ? entry : entry?.field));
    if (listed.length > SHORT_FORM_FIELDS) return true;
    const fields = tableOf(form)?.fields || [];
    return listed.some((key) => FILE_TYPES.has(fields.find((field) => field.key === key)?.type));
  });
}
