import { TAG, TEMPLATE_LIMITS, counted, defaultGreeting, templateProblems } from "../shared/templateBody.js";
import { freeTag, notesFileProblems, oneLine } from "./templates.js";

// A template a link opens (D-98, amended 2026-12-16): a bot someone shared, which becomes a template of the adder's
// home. It is held to a home template's rules, as a drafted one is (checkedDraft), when it is added from its link; and
// whatever keeps such templates may hold it to the same before it is shared, with the same plain sentences.

/**
 * The home template a shared bot becomes in the adder's home: its job, skills and greeting (the default greeting when
 * it has none), its description in a line, and its tag, or one from its name, free of `taken`.
 * @param {{ name: string, tag?: string, description?: string, greeting?: string, instructions?: string, skills?: unknown[] }} shared
 * @param {Set<string>} taken
 */
export function sharedTemplateBody(shared, taken) {
  const description = oneLine(shared.description || `${shared.name}, from a shared link.`, TEMPLATE_LIMITS.description);
  return {
    tag: freeTag(TAG.test(String(shared.tag || "")) ? shared.tag : shared.name, taken),
    description,
    greeting: String(shared.greeting || "").trim() || defaultGreeting(shared.name, description),
    instructions: String(shared.instructions || "").trim(),
    skills: Array.isArray(shared.skills) ? shared.skills : []
  };
}

const lengthOf = (text) => String(text || "").length;
// A skill as people know it: by its name, or by its place when it has none.
const skillCalled = (skill, index) => (String(skill?.name || "").trim() ? `"${oneLine(skill.name, 60)}"` : `number ${index + 1}`);

/**
 * One of templateProblems' problems in plain words about the shared bot (`kind` says what it's about, for whoever adds
 * what to do about it), or null for one a shared bot's home template never has (its tag and description are made fit).
 */
function plainProblem({ field }, body) {
  const { greeting, instructions, skills } = body;
  if (field === "greeting") {
    return lengthOf(greeting) > TEMPLATE_LIMITS.greeting
      ? { kind: "greeting", text: `Its greeting is ${counted(lengthOf(greeting))} characters; a shared bot's can have at most ${counted(TEMPLATE_LIMITS.greeting)}.` }
      : { kind: "greeting", text: "Its greeting doesn't say where the person's name goes ({firstName})." };
  }
  if (field === "instructions") {
    return instructions
      ? { kind: "long-instructions", text: `Its instructions are ${counted(lengthOf(instructions))} characters; a shared bot can have at most ${counted(TEMPLATE_LIMITS.instructions)}.` }
      : { kind: "no-instructions", text: "It has no instructions." };
  }
  if (field === "skills") {
    return skills.length
      ? { kind: "skills", text: `It has ${skills.length} skills; a shared bot can have at most ${TEMPLATE_LIMITS.skills}.` }
      : { kind: "no-skills", text: "It has no skills yet." };
  }
  // A bot with no skills has no Getting started skill either: "no skills" says it.
  if (field === "setup") {
    return skills.length ? { kind: "setup", text: "It has no Getting started skill, which says what it needs to know and when to ask." } : null;
  }
  const part = /^skills\.(\d+)\.(name|description|instructions)$/u.exec(field);
  if (!part) return null;
  const index = Number(part[1]);
  const skill = skills[index];
  const called = skillCalled(skill, index);
  const size = lengthOf(String(skill?.[part[2]] || "").trim());
  if (part[2] === "name") {
    return { kind: "skills", text: size ? `The name of its skill ${called} is ${size} characters; a skill's can have at most ${TEMPLATE_LIMITS.skillName}.` : `Its skill ${called} has no name.` };
  }
  if (part[2] === "description") {
    return { kind: "skills", text: size ? `What its skill ${called} is for is ${size} characters; a skill's can have at most ${TEMPLATE_LIMITS.skillDescription}.` : `Its skill ${called} doesn't say what it's for.` };
  }
  return { kind: "skills", text: size ? `The steps of its skill ${called} are ${counted(size)} characters; a skill's can have at most ${counted(TEMPLATE_LIMITS.skillInstructions)}.` : `Its skill ${called} has no steps.` };
}

/** Where in a shared bot a notes-in-a-file sentence is, as people know its parts. */
function notesPlace(field, skills) {
  const part = /^skills\.(\d+)\./u.exec(field);
  if (part) return `Its skill ${skillCalled(skills[Number(part[1])], Number(part[1]))}`;
  return { greeting: "Its greeting", description: "Its description" }[field] || "It";
}

/**
 * Why a shared bot isn't good enough to be a home template, as plain sentences about it (`{ kind, text }`), empty when
 * it is: a home template's rules (templateProblems, with its tag and description made fit as adding it makes them) and
 * no notes kept in a file (D-305). `kind` is "greeting", "no-instructions", "long-instructions", "no-skills", "skills",
 * "setup" or "notes-file".
 * @param {{ name: string, tag?: string, description?: string, greeting?: string, instructions?: string, skills?: unknown[] }} shared
 * @returns {Array<{ kind: string, text: string }>}
 */
export function sharedTemplateProblems(shared) {
  const body = sharedTemplateBody(shared, new Set());
  const plain = templateProblems(body).map((problem) => plainProblem(problem, body)).filter(Boolean);
  // notesFileProblems quotes the sentence; its advice names the tool, so people get it in their own words.
  const notes = notesFileProblems(body).map(({ field, text }) => ({
    kind: "notes-file",
    text: `${notesPlace(field, body.skills)} tells the bot to keep notes in a file (${/\(("[^]*")\)/u.exec(text)?.[1] ?? ""}); bots keep what they learn in their own notes now.`
  }));
  return [...plain, ...notes];
}
