/**
 * What the bot is told of a page the computer didn't picture because it hadn't drawn yet (D-154, 2026-12-07,
 * pagePicture.js): nothing is under the reply for it, so it never says it has shown it. Nothing for a page pictured.
 * @param {{ stillLoading?: boolean } | null | undefined} page what a computer's step answered
 */
export const pictureTold = (page) => (page?.stillLoading
  ? { picture: "The page is still loading, so no picture of it is shown under your reply: don't say you've shown it." }
  : {});
