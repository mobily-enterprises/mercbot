// Together AI (D-45): the one type premium AI accepts (D-72). It serves DeepSeek's Flash model through an
// OpenAI-style chat API, at its December release, 1214 (D-326). Its API reports no balance; its billing page is `billingUrl`.
export const together = Object.freeze({
  id: "together",
  name: "Together AI",
  baseURL: "https://api.together.xyz/v1",
  model: "deepseek-ai/DeepSeek-V4.1-Flash-1214",
  billingUrl: "https://api.together.ai/settings/billing"
});
