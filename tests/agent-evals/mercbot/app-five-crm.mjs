import { fieldsOf, judgeNewApp } from "./helpers.mjs";
// One of five kinds of app made from scratch (D-334): a small CRM, whose deals move through stages and only some may win them.
export const builder = true;
export const prompt = "I'd like a small CRM for our sales team. We keep companies and the contacts who work at them. Each deal is with a company and moves through stages: Lead, Qualified, Proposal, then Won or Lost. Only owners and admins may mark a deal as Won.";

const MANAGERS = ["owner", "admin"];
/** Whether a field's moves keep its Won to owners and admins (pieceMoves.js, moves.by), whatever its case. */
function keepsWonToManagers(field) {
  const by = field.options?.moves?.by;
  if (!by || typeof by !== "object") return false;
  const won = (field.options.choices || []).map(String).find((choice) => choice.toLowerCase() === "won");
  const roles = won === undefined ? null : by[won];
  return Array.isArray(roles) && roles.length > 0 && roles.every((role) => MANAGERS.includes(role));
}

/** The case's rule, or why the app lacks it: a stage field whose moves keep Won to owners and admins, or a rule script. */
export const holdsRule = ({ tables, scripts }) =>
  (tables.some((table) => fieldsOf(table).some(keepsWonToManagers)) || scripts.some((script) => script.kind === "rule") ? null : "nothing keeps Won to owners and admins");

export async function judge(ctx) {
  return judgeNewApp(ctx, { also: holdsRule });
}
