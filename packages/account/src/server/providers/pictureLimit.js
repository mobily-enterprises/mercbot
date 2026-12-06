// A picture request asks for no more output than its picture and room for its thinking (D-272, D-273), so a reply
// can't run on.

// The tokens a picture of each size is (Gemini's imageConfig.imageSize: "1K", its default, "2K" or "4K"), for
// gemini-3.1-flash-image: Google's table "Aspect ratios and image size" (3.1 Flash Image),
// https://ai.google.dev/gemini-api/docs/image-generation (now aistudio.google.com/docs/image-generation), read
// 2026-12-06: 1,120 at 1K, 1,680 at 2K and 2,520 at 4K, the same for every aspect ratio it lists.
export const PICTURE_TOKENS = Object.freeze({ "1K": 1120, "2K": 1680, "4K": 2520 });
// What a picture request may write besides its picture: its thinking, which it always does, and any text. Every
// picture call measured wrote 373 to 407 tokens beyond its picture at the model's lowest thinking (2026-12-06); this
// leaves room for that and more, so a picture is never cut off for it.
export const PICTURE_TEXT_TOKENS = 1024;

/**
 * fetch that sends a picture request (Gemini's, asking for IMAGE output) asking for no more output than its picture at
 * the size it asks for (1K when it names none) and PICTURE_TEXT_TOKENS, or less when it names less. Any other request,
 * and one at a size with no count here, is sent as it is.
 * @param {typeof fetch} send
 * @returns {typeof fetch}
 */
export function pictureLimitFetch(send) {
  return (url, init = {}) => {
    let body = null;
    try {
      body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    } catch {
      // Not JSON: nothing to limit.
    }
    const config = body?.generationConfig;
    if (!config?.responseModalities?.includes("IMAGE")) return send(url, init);
    const tokens = PICTURE_TOKENS[config.imageConfig?.imageSize || "1K"];
    if (!tokens) return send(url, init);
    const most = Math.min(Number(config.maxOutputTokens) || Infinity, tokens + PICTURE_TEXT_TOKENS);
    return send(url, { ...init, body: JSON.stringify({ ...body, generationConfig: { ...config, maxOutputTokens: most } }) });
  };
}
