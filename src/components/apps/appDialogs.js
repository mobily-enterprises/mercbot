import { formFieldKey, isFormHeading, someStep } from "@local/apps/shared";

// A form's main action in a dialog that fills a phone's screen (D-167): Material 3's full-screen dialog has it in its
// top bar, beside Close and the title. Pure, for AppDialog and AppForm.

/**
 * Every part of a dialog's content at any depth (in a row, a grid, a tab, a form's buttons), leaving out the dialogs it
 * holds, which are their own.
 * @param {any[]} content The dialog's parts.
 * @returns {any[]}
 */
function dialogParts(content, found = []) {
  for (const part of Array.isArray(content) ? content : []) {
    if (!part || typeof part !== "object" || part.type === "dialog") continue;
    found.push(part);
    dialogParts(part.content, found);
    dialogParts(part.buttons, found);
    (Array.isArray(part.tabs) ? part.tabs : []).forEach((tab) => dialogParts(tab?.content, found));
  }
  return found;
}

/** A dialog's form, wherever it is in its content (dialogParts); null when it holds none. */
export const dialogForm = (content) => dialogParts(content).find((part) => part.type === "form") ?? null;

/**
 * Whether a dialog asks a question: a button in it commits an answer, its steps (an `if`'s branches included) closing
 * the dialog or going to a screen, as "Remove it?" does with its Remove. Without a form, such a dialog ends in Cancel.
 * @param {any[]} content The dialog's parts.
 */
export const asksQuestion = (content) => dialogParts(content).some((part) => part.type === "button" && someStep(part.do, (step) => "closeDialog" in step || "go" in step));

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
const SHORT_FORM_FIELDS = 2;
const FILE_TYPES = new Set(["file", "image"]);

/**
 * Whether a dialog's content is a long or complex form, which Material 3 gives the whole of a phone's screen (D-170
 * amended): a form of more than two fields, one with a file or picture field, or line items, wherever they are in it
 * (dialogParts). Anything shorter is the basic dialog there too, with Cancel and its main action at its foot.
 * @param {any[]} content The dialog's parts.
 * @param {(form: any) => ({ fields: { key: string, type: string }[] } | null)} tableOf The table a form shows.
 */
export function longForm(content, tableOf) {
  const parts = dialogParts(content);
  if (parts.some((part) => part?.type === "lines")) return true;
  return parts.filter((part) => part?.type === "form").some((form) => {
    // A section heading among its fields ({ heading }) is no field.
    const listed = (Array.isArray(form.fields) ? form.fields : []).filter((entry) => !isFormHeading(entry)).map(formFieldKey);
    if (listed.length > SHORT_FORM_FIELDS) return true;
    const fields = tableOf(form)?.fields || [];
    return listed.some((key) => FILE_TYPES.has(fields.find((field) => field.key === key)?.type));
  });
}
