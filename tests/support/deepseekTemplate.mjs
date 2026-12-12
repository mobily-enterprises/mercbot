// What DeepSeek's model reads for an OpenAI-style request body: its chat template, in the order and with the special
// tokens it renders them (D-274). A prompt cache matches the rendered tokens from their start, so this, not the body's
// JSON, is what two requests share. Ported from deepseek-ai/DeepSeek-V4.1-Flash's chat_template.jinja on Hugging Face
// (revision 314113f8, read 2026-12-06), the model Together and DeepInfra serve (providers/together.js, deepinfra.js):
// - the first system message, then the tool definitions ("## Tools" and each function's JSON, one a line), which "attach
//   to a leading system message, or to a new empty one";
// - a later system message counts as a user turn, rendered where it is: only the first system text is before the tools;
// - consecutive user messages and tool results merge into one user turn, joined by a blank line, each tool result in
//   <tool_result>…</tool_result> and in the order of the calls before it;
// - in thinking mode, the default, the system turn starts with the reasoning effort ("high" 75, "max" 100); in chat mode
//   (`thinking: { type: "disabled" }`) there is no system turn unless the request has a system message or tools;
// - after a user turn comes "<｜Assistant｜>" and <think> (</think> in chat mode, or before an earlier answer when the
//   request has no tools): before the answer that follows it, or, last, the answer the model is to write. A request that
//   ends with an answer opens none after it;
// - an assistant turn is its reasoning then </think> (left out in chat mode, and, without tools, before the last user
//   turn), its words, then its tool calls as a "<｜DSML｜ calls>" block, each parameter as the model wrote it (a string
//   as is, anything else as JSON).
// tests/server/deepseekTemplate.test.js checks it against the real template's renderings in tests/support/deepseek/.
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

const IMAGE = "<｜deepseek_image｜>";

/** A message's words: its text, or its parts' texts (an image as the model's image mark) joined by a blank line. */
const textOf = (content) => (typeof content === "string"
  ? content
  : (content || []).filter((part) => ["text", "image", "image_url"].includes(part.type)).map((part) => (part.type === "text" ? part.text || "" : IMAGE)).join("\n\n"));

/** A user message's parts as the template writes each one. */
const userBlocks = (content) => (typeof content === "string" || content == null
  ? [content || ""]
  : content.map((part) => {
    if (part.type === "text") return part.text || "";
    return ["image", "image_url"].includes(part.type) ? IMAGE : `[Unsupported ${part.type}]`;
  }));

/**
 * The turns the template renders, in order: consecutive user messages and tool results become one user turn of blocks
 * (each labelled by its message), a tool result as `<tool_result>…</tool_result>`; within one user turn, tool results
 * go in the order the last assistant turn before it called them (a result whose call isn't there counts as its first).
 */
function turnsOf(messages) {
  const turns = [];
  messages.forEach((message, index) => {
    const words = textOf(message.content);
    const label = `message ${index + 1} (${message.role}): ${JSON.stringify(words.slice(0, 60))}`;
    const previous = turns.at(-1);
    if (message.role === "user" || message.role === "tool") {
      const blocks = message.role === "tool"
        ? [{ label, text: `<tool_result>${words}</tool_result>`, result: message.tool_call_id || "" }]
        : userBlocks(message.content).map((text) => ({ label, text }));
      if (previous?.role === "user") previous.blocks.push(...blocks);
      else turns.push({ role: "user", blocks });
    } else {
      turns.push({ role: message.role, message, label });
    }
  });
  let calls = [];
  for (const turn of turns) {
    if (turn.role === "assistant" && turn.message.tool_calls?.length) calls = turn.message.tool_calls.map((call) => call.id || "");
    const results = turn.role === "user" ? turn.blocks.filter((block) => block.result !== undefined) : [];
    if (results.length < 2) continue;
    const orderOf = (block) => calls.reduce((found, id, at) => (id && id === block.result ? at : found), 0);
    const sorted = [...results].sort((one, two) => orderOf(one) - orderOf(two));
    turn.blocks = turn.blocks.map((block) => (block.result !== undefined ? sorted.shift() : block));
  }
  return turns;
}

/** An assistant turn's tool calls as the template writes them, each parameter in the order of the model's arguments. */
function dsmlCalls(calls) {
  if (!calls?.length) return "";
  const invoke = (call) => {
    // The model's server reads the arguments' JSON into an object before the template sees them (vLLM, SGLang).
    const read = call.function.arguments ? JSON.parse(call.function.arguments) : {};
    const args = read && typeof read === "object" && !Array.isArray(read) ? read : { arguments: read };
    const parameters = Object.entries(args).map(([name, value]) => (typeof value === "string"
      ? `<｜DSML｜ parameter name="${name}" string="true">${value}</｜DSML｜ parameter>`
      : `<｜DSML｜ parameter name="${name}" string="false">${toJson(value)}</｜DSML｜ parameter>`));
    return `<｜DSML｜ invoke name="${call.function.name}">\n${parameters.join("\n")}\n</｜DSML｜ invoke>`;
  };
  return `\n\n<｜DSML｜ calls>\n${calls.map(invoke).join("\n")}\n</｜DSML｜ calls>`;
}

/**
 * The rendered prompt of an OpenAI-style request body, in labelled parts: `[{ label, text }]`, whose texts joined are
 * what the model reads, up to the answer it is to write (none when the body ends with its answer).
 * @param {{ messages: Array<{ role: string, content: unknown }>, tools?: Array<{ function: object }>, reasoning_effort?: string|number, thinking?: { type: string } }} body
 */
export function renderedParts(body) {
  const thinking = body.thinking?.type !== "disabled";
  const effort = body.reasoning_effort ?? "high";
  const tools = body.tools?.length ? body.tools : null;
  const turns = turnsOf(body.messages || []);
  // The tools attach to a leading system message, or to a new empty one.
  if (tools && turns[0]?.role !== "system") turns.unshift({ role: "system", added: true });
  const parts = [{ label: "the start", text: BOS }];
  if (!turns.length) return parts;
  // A later system message counts as a user turn; without tools, the reasoning of answers before the last one is left out.
  const lastUser = turns.reduce((last, turn, index) => (turn.role === "user" || (turn.role === "system" && index > 0) ? index : last), -1);
  const keepsReasoning = (index) => thinking && (tools || index > lastUser);
  parts.push({
    label: "the system turn's opening",
    text: `${thinking || turns[0].role === "system" ? "<｜System｜>" : ""}${thinking ? `Reasoning Effort: ${EFFORT[effort] ?? effort} (range 1-100, the higher the value, the more thorough the reasoning)\n\n` : ""}`
  });
  let opening = "";
  turns.forEach((turn, index) => {
    if (turn.role === "system" && index === 0) {
      if (!turn.added) parts.push({ label: "the system text", text: textOf(turn.message.content) });
      if (tools) {
        parts.push({ label: "the tools' heading", text: `\n\n${TOOLS_HEAD}` });
        tools.forEach((tool, at) => parts.push({ label: `tool ${tool.function.name}`, text: `${at ? "\n" : ""}${toJson(tool.function)}` }));
        parts.push({ label: "the tools' ending", text: TOOLS_END });
      }
    } else if (turn.role === "system") {
      parts.push({ label: turn.label, text: `${opening}<｜System｜>${textOf(turn.message.content)}` });
    } else if (turn.role === "user") {
      turn.blocks.forEach((block, at) => parts.push({ label: block.label, text: `${at ? "\n\n" : `${opening}<｜User｜>`}${block.text}` }));
    } else {
      const { message } = turn;
      const thought = keepsReasoning(index) ? `${message.reasoning_content ?? message.thinking ?? ""}</think>` : "";
      parts.push({ label: turn.label, text: `${opening}${thought}${textOf(message.content)}${dsmlCalls(message.tool_calls)}<｜end▁of▁sentence｜>` });
    }
    // After a user turn (or a later system message) comes the assistant's opening: before the answer that follows it,
    // or, last, the answer the model is to write.
    const answers = index === turns.length - 1 || turns[index + 1].role === "assistant";
    const asks = turn.role === "user" || (turn.role === "system" && index > 0);
    opening = answers && asks ? `<｜Assistant｜>${thinking && (tools || index >= lastUser) ? "<think>" : "</think>"}` : "";
  });
  if (opening) parts.push({ label: "the answer's opening", text: opening });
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
