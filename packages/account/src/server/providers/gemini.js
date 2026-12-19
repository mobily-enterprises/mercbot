const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
// Gemini 3.1 Flash Image, stable, draws pictures at 512px, 1K, 2K and 4K, in 14 shapes, from up to 14 pictures given
// (aistudio.google.com/docs/models/gemini-3.1-flash-image and aistudio.google.com/docs/image-generation, formerly
// ai.google.dev/gemini-api/docs/image-generation, read 2026-12-06; D-273).
const MODEL = "gemini-3.1-flash-image";
// Gemini 3.8 Flash, stable, reads pictures well and cheaply (aistudio.google.com/docs/models, read 2026-12-18). Named
// exactly, never by an alias such as gemini-flash-latest, which Google moves to a newer model, at its own price, without
// a word: a call is recorded with the model it names, and a copy that keeps its providers' prices prices it by that name.
const READING_MODEL = "gemini-3.8-flash";
// The longest answer a photo read asks for: its fields, a few lines of JSON, with room to spare.
const READING_OUTPUT = 1024;
// A picture is drawn with every harm category Gemini's API can be set for at its strictest: anything rated a low
// chance of harm or more is refused, as "blocked" (D-90).
const PICTURE_SAFETY = Object.freeze(
  ["HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT"]
    .map((category) => Object.freeze({ category, threshold: "BLOCK_LOW_AND_ABOVE" }))
);

/**
 * A picture from a prompt and the pictures to start from, which it edits rather than drawing afresh, at `size`
 * (Gemini's imageSize: "1K", "2K" or "4K") and `aspectRatio` (left out, Gemini keeps the shape of the pictures given):
 * `{ picture: { data, type } }`, or `{ refused, detail }` saying why there's none: "not-enabled" (the project's
 * billing allows no picture requests), "busy" (at its limit), "blocked" (Gemini wouldn't draw it, with its reason) or
 * "failed" (Gemini's own message). It's sent to `baseURL`, the layer's own address as the caller has it (a test copy's
 * stand-in model has its own, D-83); readPicture's likewise.
 * @param {{ baseURL: string, apiKey: string, prompt: string, sources: { type: string, data: Buffer }[], size: string, aspectRatio?: string, fetch: typeof fetch }} request
 * @returns {Promise<{ picture: { data: Buffer, type: string } } | { refused: "not-enabled" | "busy" | "blocked" | "failed", detail?: string }>}
 */
async function makePicture({ baseURL, apiKey, prompt, sources, size, aspectRatio, fetch: send }) {
  const response = await send(`${baseURL}/models/${MODEL}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": apiKey, "content-type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [
            ...sources.map((source) => ({ inlineData: { mimeType: source.type, data: source.data.toString("base64") } })),
            { text: prompt }
          ]
        }
      ],
      safetySettings: PICTURE_SAFETY,
      // An image alone, at the model's lowest thinking: it always thinks, and its thinking is billed whether it's shown
      // or not (aistudio.google.com/docs/image-generation, "Controlling thinking levels": minimal or high; D-273).
      generationConfig: {
        responseModalities: ["IMAGE"],
        thinkingConfig: { thinkingLevel: "minimal" },
        imageConfig: { ...(aspectRatio ? { aspectRatio } : {}), imageSize: size }
      }
    }),
    signal: AbortSignal.timeout(150000)
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 429 && /limit: 0\b/u.test(body.error?.message || "")) return { refused: "not-enabled" };
  if (response.status === 429) return { refused: "busy" };
  if (!response.ok) return { refused: "failed", detail: body.error?.message || `The picture service answered ${response.status}.` };
  const part = body.candidates?.[0]?.content?.parts?.find((entry) => entry.inlineData?.data);
  if (!part) return { refused: "blocked", detail: body.promptFeedback?.blockReason || body.candidates?.[0]?.finishReason || "no picture came back" };
  return { picture: { data: Buffer.from(part.inlineData.data, "base64"), type: part.inlineData.mimeType || "image/png" } };
}

/**
 * What a picture shows, read as `instructions` say into a JSON object of the string `fields`: `{ text }`, the model's
 * answer, or `{ status, detail }` when Gemini refused, with its own message. A request that never reaches Gemini throws.
 * @param {{ baseURL: string, apiKey: string, instructions: string, prompt: string, picture: { type: string, data: Buffer }, fields: string[], fetch: typeof fetch }} request
 * @returns {Promise<{ text: string } | { status: number, detail: string }>}
 */
async function readPicture({ baseURL, apiKey, instructions, prompt, picture, fields, fetch: send }) {
  const response = await send(`${baseURL}/models/${READING_MODEL}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": apiKey, "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instructions }] },
      contents: [
        {
          role: "user",
          parts: [{ inlineData: { mimeType: picture.type, data: picture.data.toString("base64") } }, { text: prompt }]
        }
      ],
      // The photo at high resolution, which Gemini bills as 1,120 tokens whatever its size, and an answer of at most
      // READING_OUTPUT tokens, its thinking kept minimal: a few short fields need no more (the meter's hold follows both).
      generationConfig: {
        temperature: 0,
        mediaResolution: "MEDIA_RESOLUTION_HIGH",
        maxOutputTokens: READING_OUTPUT,
        thinkingConfig: { thinkingLevel: "minimal" },
        responseMimeType: "application/json",
        responseSchema: { type: "OBJECT", properties: Object.fromEntries(fields.map((field) => [field, { type: "STRING" }])) }
      }
    }),
    signal: AbortSignal.timeout(60000)
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) return { status: response.status, detail: body.error?.message || "" };
  return { text: (body.candidates?.[0]?.content?.parts || []).map((part) => part.text || "").join("") };
}

// Google Gemini: the one type images accept (D-72), drawing and editing pictures
// with Gemini's picture model, and reading what a photo shows with its Flash model. Its API reports no balance.
export const gemini = Object.freeze({
  id: "gemini",
  name: "Google Gemini",
  baseURL: BASE_URL,
  model: MODEL,
  makePicture,
  readPicture
});
