import { celSchema, evaluateFormula, formulaRecord, isFormula, plainValue } from "../shared/formulas.js";

/**
 * What a create form sends once its button has added the record (`onSubmit`, D-137), or a form of its own fields once
 * its button has run (D-334): each email or notice, its formulas
 * worked out with the record as it was saved (`made.values`, by field names) as `record`, through the app's sending
 * (its switches and daily limits; a visitor's emails at most 3 a day to one address). The record stays whatever happens:
 * a send that's refused or fails is said to a member (an effect) and only logged for a visitor. Answers the effects.
 * @param {{ sending: object }} parts the app's sending (appSending.js)
 * @param {object} actx the action's ctx (a visitor's or a member's)
 * @param {object} loaded the app as the runtime loaded it
 * @param {object} formNode the form
 * @param {{ table: string, id: string, values: object } | null} made the record its button added; null for a form of its
 *   own fields (D-334), which adds none: its formulas see what was typed as `form`, already in `page`
 * @param {{ variables: object, scope: object, functions: object | null }} page what the action's formulas see
 */
export async function sendOnSubmit({ sending }, actx, loaded, formNode, made, { variables, scope, functions }) {
  const table = made ? loaded.tableNamed(made.table) : null;
  const record = table ? formulaRecord(table, { ...made.values, id: made.id }) : null;
  const seen = table
    ? { variables: { ...variables, record: celSchema(table) }, values: { ...scope, record } }
    : { variables, values: scope };
  const evaluate = (value) => (isFormula(value) ? plainValue(evaluateFormula(seen.variables, value, seen.values, functions)) : value);
  const effects = [];
  for (const send of formNode.onSubmit || []) {
    try {
      if (send.email) {
        const { to, subject, text } = send.email;
        const mail = { to: evaluate(to), subject: evaluate(subject), text: evaluate(text) };
        await sending.email(actx, loaded.app, mail, { visitor: Boolean(actx.visitor) });
      } else if (send.notify) {
        const to = send.notify.to === "owners" ? "owners" : evaluate(send.notify.to);
        await sending.notify(actx, loaded.app, { to, text: evaluate(send.notify.text) });
      }
    } catch (error) {
      // A refusal is said in its words (a limit, a switch that's off); the server's own failure, without its cause, which
      // is logged.
      const refused = error?.statusCode >= 400 && error?.statusCode < 500;
      if (!refused) console.warn("A form's send failed; the record was saved.", error);
      if (actx.visitor) {
        if (refused) console.warn(`A public form's send was refused; the record was saved: ${error.message}`);
      } else {
        // A form of its own fields saved nothing: its button's work is done.
        const done = made ? "Saved" : "Done";
        effects.push({ notify: refused ? `${done}, but not sent: ${error.message}` : `${done}, but the ${send.email ? "email" : "notice"} wasn't sent: it couldn't go out just now.` });
      }
    }
  }
  return effects;
}
