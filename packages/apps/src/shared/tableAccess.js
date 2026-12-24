// Private tables (D-138): for each table, the home's owners and admins choose who may read its records and who may
// change them: everyone in the home (as before), owners and admins only, or named people (owners and admins too).
// Changing needs no less than reading. A public app's visitors reach what its visitor access lists (D-66), and the data
// gate keeps to this for everyone else, whatever way they come in.
export const ACCESS_LEVELS = ["everyone", "managers", "people"];
const MANAGERS = new Set(["owner", "admin"]);

/** Whether a role in the home is an owner's or an admin's. */
export const isManagerRole = (role) => MANAGERS.has(role);

// Narrowest last: everyone, then named people (owners and admins among them), then owners and admins alone.
const NARROWNESS = { everyone: 0, people: 1, managers: 2 };

/** Whether change level `change` lets in no one read level `read` leaves out, as whoever changes records must read them. */
export const changeWithinRead = (read, change) => NARROWNESS[change] >= NARROWNESS[read];

/**
 * The access a table is made with (D-138, amended 2026-12-23): a ready-made app's table its template keeps to the home's
 * owners and admins (`access: "managers"`, reading and changing) is made so, before any record is in it; none is
 * everyone's. Answers its stored access (null for everyone), or undefined for anything else, which is refused.
 * @param {unknown} given
 */
export const madeAccess = (given) =>
  given === undefined || given === null ? null : given === "managers" ? { read: "managers", change: "managers", people: [] } : undefined;

/** A table's access, filled in: { read, change, people }. */
export const accessOf = (table) => ({
  read: table?.access?.read || "everyone",
  change: table?.access?.change || "everyone",
  people: (table?.access?.people || []).map(String)
});

/** Whether a table is anything but open to everyone. */
export const isPrivate = (table) => {
  const access = accessOf(table);
  return access.read !== "everyone" || access.change !== "everyone";
};

/**
 * Whether `who` ({ person, role }, or { visitor: true }) may `mode` ("read" or "change") a table's records. Someone the
 * call names no person for (a job whose person left) reaches only tables open to everyone. A public app's visitor
 * reaches only a table everyone in the home may read (D-138 amended 2026-12-23), whatever its visitor access lists: one
 * saved before its save check refused a private table, or whose table was made private after, lists it still. Nor does
 * a visitor, who is no one of the home, change a table only some of it change (as a webhook's calls never do).
 */
export function allows(table, who, mode) {
  const access = accessOf(table);
  if (who?.visitor) return access.read === "everyone" && (mode !== "change" || access.change === "everyone");
  const level = mode === "change" ? access.change : access.read;
  if (level === "everyone") return true;
  if (!who?.person) return false;
  if (MANAGERS.has(who.role)) return true;
  return level === "people" && access.people.includes(String(who.person));
}

/** Who a level lets in, in words: "owners and admins", "owners, admins and 2 people". */
export const levelWords = (level, people = []) =>
  level === "managers" ? "owners and admins" : level === "people" ? `owners, admins and ${people.length === 1 ? "1 person" : `${people.length} people`}` : "everyone";

// Personal tables (D-145): a table made "each person's own" has one owner field, "whose" (a person), that only the data
// gate sets: to the person acting when a record is made, and never to anything else after. The gate then reaches only
// that person's records for them, everywhere.
export const OWNER_KEY = "whose";

/** A personal table's owner field, or null for a table everyone shares. */
export const ownerFieldOf = (table) => table?.fields?.find((field) => !field.obsolete && field.options?.owner === true) || null;

/** Whether a table is each person's own. */
export const isPersonal = (table) => Boolean(ownerFieldOf(table));
