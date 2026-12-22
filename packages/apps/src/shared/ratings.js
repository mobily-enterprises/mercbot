// A rating field (D-334): a number of stars from 1 to its `max`, which is 3 to 10 and 5 when left out, as a rating stored
// before it took a max of its own has none. It is stored as a number, so lists sort and filter by it and formulas read it
// as one; people tap it as stars in a form and read it as stars wherever it shows. Empty is not rated.

/** How many stars a rating may have, and has when its field doesn't say. */
export const RATING_STARS = Object.freeze({ least: 3, most: 10, usual: 5 });

/** How many stars a rating field has: its `max`, or 5. */
export const ratingStars = (field) => Number(field?.options?.max ?? RATING_STARS.usual);

/**
 * A rating's stars as words show them, filled then empty ("★★★★☆"): a value past the field's stars (its max lowered
 * since) fills them all.
 * @param {object} field
 * @param {number} value
 */
export function ratingText(field, value) {
  const stars = ratingStars(field);
  const filled = Math.max(0, Math.min(stars, Math.round(Number(value) || 0)));
  return "★".repeat(filled) + "☆".repeat(stars - filled);
}

/** A rating as a screen reader says it: "4 of 5 stars". */
export const ratingWords = (field, value) => `${Math.min(ratingStars(field), Math.round(Number(value) || 0))} of ${ratingStars(field)} stars`;
