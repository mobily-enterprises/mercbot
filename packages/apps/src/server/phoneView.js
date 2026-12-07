import { MOST_CHOICES } from "../shared/choices.js";
import { backdropStrength } from "./appStyle.js";

// What a 390 px phone shows of a screen the Builder tried, top to bottom (D-283): it can't see screens, so app_try tells
// it each part as the control the platform draws it as (chips past MOST_CHOICES drawn as a select, a select always with
// its ▾) and how strong what's behind the words is, measured as the save check measures it, so it describes what is
// there rather than what it meant to make. From the screen's outline (trial.js); hidden parts, dialogs and the bar's
// actions aren't on the screen.

const percent = (value) => `${Math.round(value * 100)}%`;
const listed = (items, key) => items.map((item) => item[key]).filter((words) => words && words !== "—").join(", ");

/** One part of a screen's outline as a phone draws it, or null when it isn't on the screen itself. */
function partLine(part) {
  if (part.hidden || part.dialog !== undefined || part.actions !== undefined) return null;
  if (part.select !== undefined) {
    return `select "${part.label}": ${part.picked}, one line with the platform's ▾, its menu ${part.multiple ? "ticking several" : "picking one"} of ${part.options}`;
  }
  if (part.chips !== undefined) {
    const items = part.items || [];
    if (part.total > MOST_CHOICES) {
      const picked = listed(items.filter((item) => item.selected), "label") || "All";
      return `select${part.menu ? ` "${part.menu}"` : ""}: ${picked}, one line with the platform's ▾, its menu of ${part.total} (chips past ${MOST_CHOICES} are drawn as a select)`;
    }
    return `${part.total} chips: ${listed(items, "label")}`;
  }
  if (part.text !== undefined) return `text "${part.text}"`;
  for (const kind of ["list", "cards", "gallery", "feed", "table"]) {
    if (part[kind] !== undefined) {
      const first = listed(part.items || part.rows || [], "title");
      return `${kind} of ${part.total ?? 0}${first ? `: ${first}` : ""}`;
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
