/**
 * The middle of a case's measures across its runs, for the evals' summary: a run that failed before it was measured
 * gives none (undefined), and counts for nothing.
 * @param {Array<number | undefined>} list
 */
export function median(list) {
  const measured = list.filter((value) => value !== undefined).sort((a, b) => a - b);
  return measured[Math.floor(measured.length / 2)];
}
