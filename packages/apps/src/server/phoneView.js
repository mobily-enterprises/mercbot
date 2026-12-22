import { MOST_CHOICES } from "../shared/choices.js";
import { ICONS } from "../shared/check.js";
import { backdropStrength } from "./appStyle.js";

// What a 390 px phone shows of a screen the Builder tried, top to bottom (D-283): it can't see screens, so app_try tells
// it each part as the control the platform draws it as (chips past MOST_CHOICES drawn as a select, a select always with
// its ▾) and how strong what's behind the words is, measured as the save check measures it, so it describes what is
// there rather than what it meant to make. From the screen's outline (trial.js); hidden parts, dialogs and the bar's
// actions aren't on the screen.

const percent = (value) => `${Math.round(value * 100)}%`;
const listed = (items, key) => items.map((item) => item[key]).filter((words) => words && words !== "—").join(", ");

/** A list's item with its row's chip after its title, as a phone draws it: "Fix the tap (a success chip: Done)". */
const withChip = (item) => (item.chip === undefined || item.chip === "—" ? item : { ...item, title: `${item.title} (${item.chipTone ? `a ${item.chipTone} chip` : "a chip"}: ${item.chip})` });
/**
 * A list's item with its row's own icon (D-334), as worked out, after its title: "Fix the tap (a success check icon)"; a
 * name the platform has no icon for is drawn as its neutral dot.
 */
const withIcon = (item) => {
  if (item.icon === undefined) return item;
  const icon = ICONS.includes(item.icon) ? `${item.icon} icon` : "dot (no icon is named that)";
  return { ...item, title: `${item.title} (a ${item.iconTone ? `${item.iconTone} ` : ""}${icon})` };
};

/** A date, date and time, yes/no or choice box (trial.js outline) as the control a phone draws. */
function boxLine(part) {
  if (part.kind === "yesno") return `checkbox "${part.input}": ${part.holds === "Yes" ? "ticked" : "unticked"}`;
  if (part.kind === "choice") return `choice "${part.input}": ${part.holds || "nothing chosen"}, one line with the platform's ▾, its menu picking one of ${part.options.length}`;
  const [name, picker] = part.kind === "datetime" ? ["date and time field", "date and time picker"] : ["date field", "date picker"];
  return `${name} "${part.input}": ${part.holds || "empty"}, a text field with the platform's ${picker}`;
}

/**
 * What a list's first row offers in its ⋮ menu, or a card's buttons, when its buttons' showIf differ from row to row (a
 * choice field's moves, D-334): ", the first's ⋮ menu: Move to Doing".
 */
function offered(kind, offers) {
  if (!Array.isArray(offers)) return "";
  const where = kind === "list" ? "⋮ menu" : "buttons";
  return offers.length ? `, the first's ${where}: ${offers.join(", ")}` : `, the first with no ${where}`;
}

/**
 * How a list or cards in their own order (D-334) are moved, when they are: ", in its own order by place: a drag handle
 * on each row, and Move up and Move down in its ⋮ menu".
 */
function ordered(kind, order) {
  if (!order) return "";
  return `, in its own order by ${order}: a drag handle on each ${kind === "list" ? "row" : "card"}, and Move up and Move down in its ⋮ menu`;
}

/**
 * A form as a phone draws it (D-334): its sequence fields read-only, since the app numbers the record as it's added, and
 * each field drawn as other than a plain box (trial.js drawnFields), such as a rating's stars.
 */
function formLine(part) {
  const notes = [
    ...(part.numbered?.length ? [`${part.numbered.join(", ")} read-only (numbered as the record is added)`] : []),
    // Its fields holding several (D-334) pick several, each shown as a chip.
    ...(part.several?.length ? [`${part.several.join(", ")} picking several, each a chip`] : []),
    // Its file and picture fields holding several add files onto their list, each listed with Remove.
    ...(part.files?.length ? [`${part.files.join(", ")} adding several files, each listed with Remove`] : []),
    ...(part.drawn || [])
  ];
  return `form "${part.form}"${notes.length ? `, ${notes.join(", ")}` : ""}`;
}

/** One part of a screen's outline as a phone draws it, or null when it isn't on the screen itself. */
function partLine(part) {
  if (part.hidden || part.dialog !== undefined || part.actions !== undefined) return null;
  if (part.select !== undefined) {
    return `select "${part.label}": ${part.picked}, one line with the platform's ▾, its menu ${part.multiple ? "ticking several" : "picking one"} of ${part.options}`;
  }
  // A box keeping a date, a yes/no or a choice (D-334) as the control a form draws for that field.
  if (part.input !== undefined && part.kind !== undefined) return boxLine(part);
  if (part.chips !== undefined) {
    const items = part.items || [];
    if (part.total > MOST_CHOICES) {
      const picked = listed(items.filter((item) => item.selected), "label") || "All";
      return `select${part.menu ? ` "${part.menu}"` : ""}: ${picked}, one line with the platform's ▾, its menu of ${part.total} (chips past ${MOST_CHOICES} are drawn as a select)`;
    }
    return `${part.total} chips: ${listed(items, "label")}`;
  }
  // An app's words as the platform draws them (D-334): Markdown, muted text, a callout and the parts it holds, and code.
  if (part.text !== undefined && part.format === "markdown") return `text in Markdown "${part.text}", drawn with its bold, links and lists`;
  if (part.text !== undefined && part.tone === "muted") return `muted text "${part.text}", in the quieter on-surface-variant`;
  if (part.text !== undefined) return `text "${part.text}"`;
  if (part.callout !== undefined) {
    const held = (part.parts || []).map(partLine).filter(Boolean);
    return `${part.tone} callout${part.callout ? ` "${part.callout}"` : ""}, a tinted box with its icon${held.length ? `, holding: ${held.join("; ")}` : ""}`;
  }
  if (part.timer !== undefined) {
    const doing = part.state === "running" ? `counting ${part.counts} each second` : part.state;
    return `timer${part.timer ? ` "${part.timer}"` : ""}: ${part.shows}, ${doing}`;
  }
  if (part.code !== undefined) return `code block${part.language ? ` in ${part.language}` : ""} "${part.code}", monospace with a Copy button`;
  // An address row opens it on a map, and a colour row shows its swatch (D-334).
  if (part.field !== undefined && part.opens) return `field "${part.field}": ${part.value}, a link opening it on a map`;
  if (part.field !== undefined && part.colour) return `field "${part.field}": ${part.value}, with its ${part.colour} swatch`;
  if (part.form !== undefined) return formLine(part);
  for (const kind of ["list", "cards", "gallery", "feed", "table"]) {
    if (part[kind] !== undefined) {
      const first = listed((part.items || part.rows || []).map(withIcon).map(withChip), "title");
      // A list whose rows are picked together (D-334) has Select over it, its bar then holding the actions.
      const picks = part.picks ? `, with Select over it to pick rows together for ${part.picks.actions.join(", ")}` : "";
      return `${kind} of ${part.total ?? 0}${first ? `: ${first}` : ""}${offered(kind, part.items?.[0]?.offers)}${ordered(kind, part.order)}${picks}`;
    }
  }
  if (part.supporting !== undefined) return `then ${part.supporting || "its supporting pane"}, ${part.where}`;
  const [kind, words] = Object.entries(part)[0] || [];
  return kind ? `${kind}${typeof words === "string" && words ? ` "${words}"` : ""}` : null;
}

/** What a phone shows of a screen: its outline's parts (trial.js) and the app's style. */
export function phoneView(parts, style) {
  const backdrop = backdropStrength(style);
  const behind = !backdrop
    ? "nothing"
    : backdrop.unmeasured
      ? "a picture whose strength can't be measured: the save check refuses it"
      : `a pattern at ${percent(backdrop.strength)} strength (${percent(backdrop.most)} at most)${backdrop.strength > backdrop.most + 1e-9 ? ": the save check refuses it" : ""}`;
  return {
    width: "390 px, top to bottom",
    parts: (Array.isArray(parts) ? parts : []).flatMap((part) => {
      const line = partLine(part);
      return line ? [line] : [];
    }),
    behind
  };
}
