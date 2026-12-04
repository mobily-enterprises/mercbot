/**
 * The middle of a list of measures (the upper one of an even count), for the evals' summaries and the measuring
 * scripts: a measure missing (undefined), such as an eval run that failed before it was measured, counts for nothing.
 * @param {Array<number | undefined>} list
 */
export function median(list) {
  const measured = list.filter((value) => value !== undefined).sort((a, b) => a - b);
  return measured[Math.floor(measured.length / 2)];
}
