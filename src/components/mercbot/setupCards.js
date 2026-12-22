// Setting a home up in amazing mode (plan item 13, J1, C-HOME-08): the picks come as cards in Mercbot's chat, one after
// another, Pick apps then Pick your crew, rather than a screen over the home. Pick apps shows Mercbot's ready-made apps
// as drawn tiles; Pick your crew the bot templates as faces, featured first; what the home has already shows as there
// and can't be picked again. The last card's Add to home sets the picks up, one by one in front of the person: each app
// installed from its template (which publishes it, D-293), then the bots added on their templates, as Add bots adds
// them. Nothing is ever replaced or taken away. Pure but for the calls it's given, so the rules are tested once;
// MercbotSetupCards.vue draws the cards.

/** The cards, in order. */
export const SETUP_STEPS = Object.freeze([
  Object.freeze({ key: "apps", title: "Pick apps", line: "Ready-made apps for what you keep track of. Pick as many as you like." }),
  Object.freeze({ key: "crew", title: "Pick your crew", line: "Bots who do real work for you, each with a job of its own." })
]);

/**
 * Whether Mercbot is still getting to know the person in his chat (the server's welcome steps in amazing mode,
 * onboarding.js "amazing-start" and gettingToKnow.js "getting-to-know"): the setup cards wait for him.
 * @param {string | null | undefined} step the chat's onboardingStep
 */
export const stillMeeting = (step) => step === "amazing-start" || step === "getting-to-know";

/**
 * The card a copy shows after the setup cards' Done (extensions.js `amazingSetupCards`): the first entry whose `visible`
 * answers yes (one without `visible` always does), asked in order; a failed answer counts as no. Null for none.
 * @param {Array<{ visible?: () => Promise<boolean> }>} entries
 */
export async function nextSetupCard(entries) {
  for (const entry of entries || []) {
    if (!entry.visible || (await entry.visible().catch(() => false)) === true) return entry;
  }
  return null;
}

/** How many bots one call adds. */
export const BOTS_AT_ONCE = 8;

/**
 * Whether Mercbot offers the setup cards: to someone who runs the home (an owner or admin), in amazing mode, while the
 * home has no bot but its main one and its starter apps' own, once on this device, and not while he's still getting to know them.
 * @param {{ amazing: boolean, manages: boolean, bots: Array<{ isMain?: boolean, starter?: boolean }> | null, offered: boolean, gettingToKnow: boolean }} home
 */
export function offersSetup({ amazing, manages, bots, offered, gettingToKnow }) {
  if (!amazing || !manages || offered || gettingToKnow || !bots) return false;
  return bots.every((bot) => bot.isMain || bot.starter);
}

/**
 * Pick apps' tiles: each ready-made app as `{ id, name, text, look, there }`, those the home has already (`there`, made
 * from that template) first.
 * @param {Array<{ key: string, name: string, description?: string, icon?: string, color?: string }>} templates
 * @param {Array<{ templateKey?: string | null }>} homeApps
 */
export function appChoices(templates, homeApps) {
  const made = new Set((homeApps || []).map((app) => app.templateKey).filter(Boolean));
  const items = (templates || []).map((template) => ({
    id: template.key,
    name: template.name,
    text: template.description || "",
    look: { icon: template.icon, color: template.color },
    there: made.has(template.key)
  }));
  return [...items.filter((item) => item.there), ...items.filter((item) => !item.there)];
}

/**
 * Pick your crew's faces: each bot template as `{ id, name, text, look, there }`, the home's own first (a bot on that
 * library template, archived too, as Add bots leaves them out), then featured ones, then the rest.
 * @param {Array<{ slug: string, tag: string, name: string, description?: string, color?: string, shape?: string, featured?: boolean }>} templates
 * @param {Array<{ template?: { tag: string, source: string } | null }>} homeBots
 */
export function crewChoices(templates, homeBots) {
  const tags = new Set((homeBots || []).filter((bot) => bot.template?.source === "library").map((bot) => bot.template.tag));
  const items = (templates || []).map((template) => ({
    id: template.slug,
    name: template.name,
    text: template.description || "",
    look: { id: template.slug, name: template.name, color: template.color, shape: template.shape },
    there: tags.has(template.tag),
    featured: Boolean(template.featured)
  }));
  const rank = (item) => (item.there ? 0 : item.featured ? 1 : 2);
  return [...items].sort((one, other) => rank(one) - rank(other));
}

/** A pick turned on or off: the ids picked after it. A tile the home has already can't be. */
export function togglePick(picked, item) {
  if (item.there) return picked;
  return picked.includes(item.id) ? picked.filter((id) => id !== item.id) : [...picked, item.id];
}

/**
 * Sets the picks up, adding only: each app, one at a time (each makes the tables it needs), installed from its
 * template; then the bots, BOTS_AT_ONCE to a call. `told(id, state)` hears each one's progress, its id `app:<key>` or
 * `bot:<slug>`: "working", then "done", "draft" (installed, not published) or "failed"; a refusal because the home has
 * it already (409) is "done".
 * @param {{ apps: string[], bots: string[] }} picks
 * @param {(id: string, state: "working" | "done" | "draft" | "failed") => void} told
 * @param {{ installApp: (key: string) => Promise<{ published?: boolean }>, addBots: (slugs: string[]) => Promise<unknown> }} calls
 */
export async function setUpPicks({ apps, bots }, told, { installApp, addBots }) {
  for (const key of apps) {
    const id = `app:${key}`;
    told(id, "working");
    try {
      const made = await installApp(key);
      told(id, made?.published === false ? "draft" : "done");
    } catch (error) {
      told(id, error?.status === 409 ? "done" : "failed");
    }
  }
  for (let at = 0; at < bots.length; at += BOTS_AT_ONCE) {
    const some = bots.slice(at, at + BOTS_AT_ONCE);
    for (const slug of some) told(`bot:${slug}`, "working");
    const state = await addBots(some).then(() => "done", (error) => (error?.status === 409 ? "done" : "failed"));
    for (const slug of some) told(`bot:${slug}`, state);
  }
}

/**
 * What the last card says once the picks are set up: how many arrived, and what didn't.
 * @param {Record<string, string>} states each pick's last state, by its id
 */
export function setupSummary(states) {
  const entries = Object.entries(states);
  const count = (kind, state) => entries.filter(([id, each]) => id.startsWith(`${kind}:`) && each === state).length;
  const apps = count("app", "done") + count("app", "draft");
  const bots = count("bot", "done");
  const failed = entries.filter(([, state]) => state === "failed").length;
  const said = (number, one, many) => `${number} ${number === 1 ? one : many}`;
  const parts = [apps && said(apps, "app", "apps"), bots && said(bots, "bot", "bots")].filter(Boolean);
  return {
    text: parts.length ? `${parts.join(" and ")} added. Your apps are a tap away on the + by the chat, and your crew is in Go to a room.` : "Nothing new was added.",
    failed: failed ? `${said(failed, "pick", "picks")} didn't go in. Ask me and I'll try again.` : ""
  };
}
