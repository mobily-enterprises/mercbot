/**
 * Apps made from a template before apps remembered which (`template_key`, 20261126120000_apps_template.cjs) never offered
 * its updates (the owner, 1 Dec): Has updates compares an app's recorded version with its template's, and they had none.
 * This links each to the template its earliest such version names ("From the To-dos template", as installing writes it), by the
 * template's name then or now (TEMPLATE_NAMES; a template removed since has nothing to link to). Its version is recorded
 * as `linked`, none of the template's, so it shows Has updates, and nothing about it changes until an owner or admin
 * takes the update, which keeps every record. One changed since (a version its template didn't make) is linked as a fork,
 * as 20261207120000_apps_forked.cjs marks them, so its own changes are never overwritten. An app the Builder made has no
 * such version and stays as it is.
 * Only changes data, adding nothing and taking nothing away a release reads: a release before this, still serving, offers
 * the same Update.
 * @param {import('knex').Knex} knex
 */
const TEMPLATE_NAMES = Object.freeze({
  Appointments: "appointments", "Asset register": "assets", "Bills and subscriptions": "subscriptions", Budget: "budget",
  CRM: "crm", Canary: "canary", "Car log": "car_log", "Chores and points": "chores", "Contact form": "contact_form",
  Contacts: "contacts", "Content calendar": "content_calendar", "Contracts and renewals": "contracts",
  "Customer feedback": "feedback", "Customer orders": "orders", "Daily takings": "takings", "Event sign-ups": "event_signups",
  "Expense claims": "expenses", "Family calendar": "family_calendar", "Family health": "family_health",
  "Family recipes": "recipes", "Films and shows": "watchlist", "Gift ideas": "gift_ideas", "Goals and key results": "okrs",
  "Habit tracker": "habits", "Health and safety incidents": "incidents", "Hiring pipeline": "hiring",
  "Home maintenance": "home_maintenance", "IT helpdesk": "helpdesk", Invoices: "invoices",
  "Job applications": "job_applications", "Jobs and work orders": "work_orders", Journal: "journal",
  "Learn to program": "learn_to_program", "Leave requests": "leave", "Meal planner and shopping list": "meal_planner",
  "Meeting notes and actions": "meetings", "Members and renewals": "memberships", "New starter onboarding": "onboarding",
  "Pet care": "pet_care", "Plant care": "plants", "Pocket money": "pocket_money", "Policies and reviews": "policies",
  Projects: "projects", "Purchase requests": "purchase_requests", "Quotes and invoices": "invoices",
  "Reading list": "reading_list", "Room bookings": "room_bookings", "School and activities": "school",
  Shopping: "shopping_list", "Shopping list": "shopping_list", "Staff records": "staff", "Staff rota": "shifts",
  Stock: "stock", Study: "study", Subscriptions: "subscriptions", "Suppliers and orders": "supplier_orders",
  Timesheets: "timesheets", "To-dos": "todos", "Training records": "training", "Trip planner": "trips",
  "Visitor sign-in": "visitor_log", Workouts: "workouts"
});
const LINKED = "linked";

async function linkTemplateApps(knex) {
  const made = (await knex.raw(`
    select a.id, substring(first.summary from '^From the (.*) template$') as template
    from apps a
    join lateral (
      select v.summary from app_versions v where v.app_id = a.id and v.summary like 'From the % template' order by v.id limit 1
    ) first on true
    where a.template_key is null and a.kind <> 'view'`)).rows;
  const byKey = new Map();
  for (const app of made) {
    const key = TEMPLATE_NAMES[app.template];
    if (key) byKey.set(key, [...(byKey.get(key) || []), app.id]);
  }
  for (const [key, ids] of byKey) {
    await knex("apps").whereIn("id", ids).whereNull("template_key").update({ template_key: key, template_version: LINKED });
  }
  await knex.raw(`
    update apps set forked_at = now()
    where template_version = ? and forked_at is null and exists (
      select 1 from app_versions v
      where v.app_id = apps.id and v.summary not like 'From the % template' and v.summary not like 'Updated from the % template'
    )`, [LINKED]);
}

exports.up = async function up(knex) {
  await linkTemplateApps(knex);
};

// Nothing to undo: an app linked here is the template's app it always was, and unlinking it would take its updates away.
exports.down = async function down() {};

exports.linkTemplateApps = linkTemplateApps;
