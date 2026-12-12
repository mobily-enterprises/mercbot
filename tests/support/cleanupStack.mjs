/**
 * A test's cleanups, run newest first whatever order the runner runs its own after-hooks in (Node 26 runs them in
 * the order they were added). Add a connection first and what uses it after; pass the stack where a helper takes the
 * test's context (appsHome), so its cleanup joins the stack too. A cleanup that fails doesn't stop the older ones (the
 * connection still closes, so the file's process ends); the test then fails with the first failure.
 * @param {{ after: (work: () => unknown) => void }} context the test's context
 * @returns {{ after: (work: () => unknown) => void }}
 */
export function cleanupStack(context) {
  const stack = [];
  context.after(async () => {
    const failures = [];
    while (stack.length) {
      const work = stack.pop();
      try {
        await work();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) throw failures[0];
  });
  return { after: (work) => stack.push(work) };
}
