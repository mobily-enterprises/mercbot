import assert from "node:assert/strict";
import test from "node:test";
import { compile } from "../../packages/apps/src/server/visitorAccess.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { asOwner } from "../support/templateTests.mjs";

// Appointments' booking page (onSubmit, D-137): once an owner or admin switches the app's notices on, a visitor's request
// tells the home's owners and admins who asked. The bots' part (the home's mailboxes, who manages it, the email and the
// notice themselves) is a stand-in that keeps what it's given.

/** Lena, signed in, books a Trim on Appointments' booking page, its notices and emails on: what was sent, and the home. */
async function booked(context, slug) {
  // Today stands still: the app's daily counts of sends are by the day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const sent = { emails: [], notices: [] };
  let home = null;
  const connected = {
    ...NO_CONNECTED_APPS,
    mailboxes: async () => [{ id: "9", app: "gmail", address: "studio@example.com" }],
    members: async () => [home.userId, "8"],
    managers: async () => [home.userId],
    notifyMembers: async (_call, notice) => sent.notices.push(notice),
    sendEmail: async (_call, mail) => {
      sent.emails.push(mail);
      return { simulated: true };
    }
  };
  home = await appsHome(context, { slug, extras: { inputs: { "mercbot.app-connected": connected } } });
  const ctx = await asOwner(home);
  const { apps, gate, registry, runtime, scripts } = home.apps;
  const { app, errors } = await home.apps.installTemplate(ctx, "appointments");
  assert.deepEqual(errors, []);
  await apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  await scripts.sending.choose(ctx.actor, await apps.find(app.slug, home.options), { notify: true, email: true, account: "9" }, home.options);
  const trim = await gate.create(ctx, "services", { name: "Trim", minutes: 30, price: 2500, bookable: true });
  const { definition } = await apps.get(app.slug, {}, home.options);
  const visitor = { signedIn: true, email: "lena@example.com" };
  const visitorCtx = { options: home.job, actor: { type: "visitor", id: null, name: "Appointments (public page)" }, visitor, access: compile(definition, await registry.loadTables(home.options), visitor) };

  await runtime.action(visitorCtx, {
    slug: app.slug,
    version: "live",
    screen: "book",
    path: "content/3/buttons/0/do",
    values: { service: String(trim.id), starts: "2030-03-04T10:00:00.000Z", name: "Lena Novak" }
  });
  return { sent, home };
}

test("a visitor's booking request tells the home's owners and admins who asked", async (context) => {
  const { sent, home } = await booked(context, "appts-booking-notice");
  assert.deepEqual(sent.notices, [{ userIds: [home.userId], text: "From Appointments: New booking request from Lena Novak" }]);
});

// The record onSubmit reads holds the visitor's email, which the gate keeps as its owner, so the email reaches them.
test("a signed-in visitor's booking request emails them that it came in", async (context) => {
  const { sent } = await booked(context, "appts-booking-email");
  assert.deepEqual(sent.emails, [{
    account: "9",
    to: ["lena@example.com"],
    subject: "We've got your booking request",
    text: "Thanks, Lena Novak. We'll confirm your appointment soon."
  }]);
});
