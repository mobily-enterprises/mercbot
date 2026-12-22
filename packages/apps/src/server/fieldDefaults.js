import { DEFAULT_TYPES, defaultFormulaProblem, limitProblem } from "../shared/fieldChecks.js";
import { isFormula } from "../shared/formulas.js";
import { RATING_STARS } from "../shared/ratings.js";
import { cleanValueOf } from "./validate.js";

// A field's own settings cleaned for the registry's checks (D-334): a rating's stars and a field's default.

/** A rating's `max` (D-334), how many stars it has, cleaned: a whole number from 3 to 10; `fail` refuses anything else. */
export function ratingMax(value, fail) {
  const stars = Number(value);
  if (!Number.isInteger(stars) || stars < RATING_STARS.least || stars > RATING_STARS.most) {
    fail(`has a max (its stars) that is a whole number from ${RATING_STARS.least} to ${RATING_STARS.most}.`);
  }
  return stars;
}

/**
 * A field's `default` (D-334) cleaned, for its checks: a formula reading only today(), now() and me, or a value of the
 * field's type within its own checks `out` and `choices`; `fail` refuses it, naming why.
 */
export function defaultOfField(type, fallback, out, choices, fail) {
  if (!DEFAULT_TYPES.has(type)) fail("can't have a default: a link, file or picture field has none.");
  if (isFormula(fallback)) {
    const problem = defaultFormulaProblem(fallback);
    if (problem) fail(`default: ${problem}`);
    return String(fallback);
  }
  let value;
  try {
    value = cleanValueOf({ type, label: "default", options: { ...out, choices } }, fallback);
  } catch (error) {
    fail(error.message);
  }
  const broken = limitProblem({ type, options: out }, value);
  if (broken) fail(`default ${broken}`);
  return value;
}
