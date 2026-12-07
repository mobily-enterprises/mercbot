// What DeepSeek's model reads for an OpenAI-style request body: its chat template, in the order and with the special
// tokens it renders them (D-274). A prompt cache matches the rendered tokens from their start, so this, not the body's
// JSON, is what two requests share. Ported from deepseek-ai/DeepSeek-V4.1-Flash's chat_template.jinja on Hugging Face
// (revision 314113f8, read 2026-12-06), the model Together and DeepInfra serve (providers/together.js, deepinfra.js):
// - the first system message, then the tool definitions ("## Tools" and each function's JSON, one a line), which "attach
//   to a leading system message, or to a new empty one";
// - a later system message counts as a user turn, rendered where it is: only the first system text is before the tools;
// - consecutive user messages (and tool results) merge into one user turn, their texts joined by a blank line;
// - in thinking mode, the default, the system turn starts with the reasoning effort ("high" 75, "max" 100).
// - an assistant turn is its reasoning in <think>, its words, then its tool calls as a "<｜DSML｜ calls>" block, each
//   parameter as the model wrote it (a string as is, anything else as JSON); a tool's result is a user turn's text.
// Each part is labelled, so a test can name where two requests first differ.

const BOS = "<｜begin▁of▁sentence｜>";
const EFFORT = Object.freeze({ low: 50, medium: 62, high: 75, max: 100 });
const TOOLS_HEAD =
  "## Tools\n\nYou have access to a set of tools to help answer the user's question. You can invoke tools by writing a \"<｜DSML｜ calls>\" block like the following:\n\n" +
  "<｜DSML｜ calls>\n<｜DSML｜ invoke name=\"$TOOL_NAME\">\n<｜DSML｜ parameter name=\"$PARAMETER_NAME\" string=\"true|false\">$PARAMETER_VALUE</｜DSML｜ parameter>\n...\n" +
  "</｜DSML｜ invoke>\n<｜DSML｜ invoke name=\"$TOOL_NAME2\">\n...\n</｜DSML｜ invoke>\n</｜DSML｜ calls>\n\n" +
  "String parameters should be specified as is and set `string=\"true\"`. For all other types (numbers, booleans, arrays, objects), pass the value in JSON format and set `string=\"false\"`.\n\n" +
  "If thinking_mode is enabled (triggered by <think>), you MUST output your complete reasoning inside <think>...</think> BEFORE any tool calls or final response.\n\n" +
  "Otherwise, output directly after </think> with tool calls or final response.\n\n### Available Tool Schemas\n\n";
const TOOLS_END = "\n\nYou MUST strictly follow the above defined tool name and parameter schemas to invoke tool calls.\n";

/** A value as Jinja's tojson writes it (Python's json.dumps: ", " and ": " between, non-ASCII kept). */
export function toJson(value) {
  if (Array.isArray(value)) return `[${value.map(toJson).join(", ")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value).filter(([, entry]) => entry !== undefined).map(([key, entry]) => `${JSON.stringify(key)}: ${toJson(entry)}`).join(", ")}}`;
  }
  return JSON.stringify(value);
}

/** An assistant turn's tool calls as the template writes them, each parameter in the order of the model's arguments. */
function dsmlCalls(calls) {
  if (!calls?.length) return "";
  const invoke = (call) => {
    const parameters = Object.entries(JSON.parse(call.function.arguments || "{}")).map(([name, value]) => (typeof value === "string"
      ? `<｜DSML｜ parameter name="${name}" string="true">${value}</｜DSML｜ parameter>`
      : `<｜DSML｜ parameter name="${name}" string="false">${toJson(value)}</｜DSML｜ parameter>`));
    return `<｜DSML｜ invoke name="${call.function.name}">\n${parameters.join("\n")}\n</｜DSML｜ invoke>`;
  };
  return `\n\n<｜DSML｜ calls>\n${calls.map(invoke).join("\n")}\n</｜DSML｜ calls>`;
}

/** A message's words: its text, or its parts' texts joined by a blank line. */
const textOf = (content) => (typeof content === "string" ? content : (content || []).filter((part) => part.type === "text").map((part) => part.text).join("\n\n"));

/**
 * The rendered prompt of an OpenAI-style request body, in labelled parts: `[{ label, text }]`, whose texts joined are
 * what the model reads, up to the turn it answers.
 * @param {{ messages: Array<{ role: string, content: unknown }>, tools?: Array<{ function: object }>, reasoning_effort?: string, thinking?: { type: string } }} body
 */
export function renderedParts(body) {
  const thinking = body.thinking?.type !== "disabled";
  const parts = [{ label: "the start", text: BOS }];
  const messages = body.messages || [];
  const leading = messages[0]?.role === "system";
  parts.push({
    label: "the system turn's opening",
    text: `<｜System｜>${thinking ? `Reasoning Effort: ${EFFORT[body.reasoning_effort || "high"]} (range 1-100, the higher the value, the more thorough the reasoning)\n\n` : ""}`
  });
  if (leading) parts.push({ label: "the system text", text: textOf(messages[0].content) });
  if (body.tools?.length) {
    parts.push({ label: "the tools' heading", text: `\n\n${TOOLS_HEAD}` });
    body.tools.forEach((tool, index) => parts.push({ label: `tool ${tool.function.name}`, text: `${index ? "\n" : ""}${toJson(tool.function)}` }));
    parts.push({ label: "the tools' ending", text: TOOLS_END });
  }
  let previous = "system";
  messages.slice(leading ? 1 : 0).forEach((message, index) => {
    const words = textOf(message.content);
    const label = `message ${index + 1} (${message.role}): ${JSON.stringify(words.slice(0, 60))}`;
    if (message.role === "user" || message.role === "tool") {
      // A user turn goes on from the one before it; a later system message is a turn of its own, where it is.
      parts.push({ label, text: previous === "user" ? `\n\n${words}` : `<｜User｜>${words}` });
      previous = "user";
    } else if (message.role === "system") {
      parts.push({ label, text: `<｜System｜>${words}` });
      previous = "system";
    } else {
      const thought = message.reasoning_content ? `<think>${message.reasoning_content}</think>` : "</think>";
      parts.push({ label, text: `<｜Assistant｜>${thought}${words}${dsmlCalls(message.tool_calls)}<｜end▁of▁sentence｜>` });
      previous = "assistant";
    }
  });
  parts.push({ label: "the answer's opening", text: `<｜Assistant｜>${thinking ? "<think>" : "</think>"}` });
  return parts;
}

/** The whole rendered prompt of a request body. */
export const rendered = (body) => renderedParts(body).map((part) => part.text).join("");

/**
 * Where two request bodies' rendered prompts first differ: the length of what they share, and the part of each that
 * byte is in (null when one is the other's start).
 */
export function firstDifference(a, b) {
  const [left, right] = [renderedParts(a), renderedParts(b)];
  const [one, two] = [left.map((part) => part.text).join(""), right.map((part) => part.text).join("")];
  let shared = 0;
  while (shared < one.length && shared < two.length && one[shared] === two[shared]) shared += 1;
  const partAt = (parts, at) => {
    let end = 0;
    for (const part of parts) {
      end += part.text.length;
      if (at < end) return part.label;
    }
    return null;
  };
  return { shared, sharedText: one.slice(0, shared), left: partAt(left, shared), right: partAt(right, shared) };
}
