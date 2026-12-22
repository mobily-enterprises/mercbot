import { reactive, ref } from "vue";
import { arrive } from "./arrivals.js";

// A new app arriving (amazing mode, P21, plan item 26; J3 step 7): the Builder saved a draft, and its card in the chat
// (MercbotAppDraftCard.vue) sends the draft's bubble out of itself into the bubbles (MercbotAppBubbles.vue), so the
// person sees where the app lives now. Publishing turns its dashed ring solid, with a burst of eight dots round it. The
// card and the bubbles never see each other: the card says a draft arrived here (`announceArrival`), and the bubbles,
// once the draft's bubble is drawn, fly it from there (`landArrivals`), as every new thing arrives (arrivals.js); the
// card says a draft was published (`notePublished`), and the bubble bursts (`publishedDrafts`). One-off transforms, a
// short cross-fade under reduced motion.

/** How new a draft card must be for its bubble to fly out of it, in ms: the Builder's "ready" call can wait a while. */
export const ARRIVAL_FRESH_MS = 10 * 60 * 1000;

/** How long an arrival waits for its bubble to be drawn (the home's apps read again), in ms. */
export const ARRIVAL_WAITS_MS = 8000;

/** How long a published bubble's burst shows, in ms (its dots' own animation is shorter). */
export const BURST_MS = 900;

/** How many dots burst round a bubble whose app was published. */
export const BURST_DOTS = 8;

/**
 * Whether a draft card's bubble flies out of it now: a card naming an app, still a draft, posted a moment ago, that
 * hasn't sent its bubble already on this page (a chat opened again, or the card drawn again, never flies twice).
 * @param {{ id?: string | number, createdAt?: string, body?: { slug?: string } }} message
 * @param {number} now
 * @param {Set<string>} flown the cards whose bubble flew already
 */
export function arrivesNow(message, now, flown) {
  if (!message?.body?.slug || message.id == null || flown.has(String(message.id))) return false;
  const at = message.createdAt ? new Date(message.createdAt).getTime() : Number.NaN;
  return Number.isFinite(at) && now - at >= -60_000 && now - at <= ARRIVAL_FRESH_MS;
}

/**
 * Where the bubble starts: its own size, at the card's trailing edge, so it pops out of the card rather than the card
 * shrinking into a bubble.
 * @param {{ left: number, top: number, width: number, height: number }} card
 * @param {number} size the bubble's size, in px
 */
export function arrivalStart(card, size) {
  const left = card.left + Math.max(0, card.width - size - 16);
  const top = card.top + Math.max(0, (card.height - size) / 2);
  return { left: Math.round(left), top: Math.round(top), width: size, height: size };
}

/**
 * The burst's dots: `count` points on a circle of `radius` px round the bubble's centre, the first straight up, going
 * round clockwise; each dot travels from the centre to its point.
 * @param {number} radius
 * @param {number} [count]
 */
export function burstDots(radius, count = BURST_DOTS) {
  return Array.from({ length: count }, (_, at) => {
    const angle = (2 * Math.PI * at) / count;
    // `+ 0`: a point on an axis is at 0, never -0.
    return { x: Math.round(Math.sin(angle) * radius) + 0, y: Math.round(-Math.cos(angle) * radius) + 0 };
  });
}

// readable-check: allow module-state - shared resource: the draft cards that arrived, between the chat that shows them and the bubbles
const waiting = new Map();
// readable-check: allow module-state - shared resource: the cards whose bubble flew, so it flies once a page
const flown = new Set();
/** Counts arrivals, so the bubbles look for their bubble as one comes. */
// readable-check: allow module-state - shared resource: the chat's draft cards tell the bubbles a draft arrived
export const arrivals = ref(0);

/**
 * A draft card arrived: its bubble flies out of `element` (the card) once it's drawn, if it's drawn soon. Answers
 * whether it will (arrivesNow).
 * @param {{ id?: string | number, createdAt?: string, body?: { slug?: string } }} message
 * @param {{ getBoundingClientRect: () => DOMRect } | null} element
 * @param {number} [now]
 */
export function announceArrival(message, element, now = Date.now()) {
  if (!element || !arrivesNow(message, now, flown)) return false;
  flown.add(String(message.id));
  waiting.set(message.body.slug, { element, at: now });
  arrivals.value += 1;
  return true;
}

/**
 * Where `slug`'s bubble flies from (the card as it is now), forgotten as it's given; null when no card waits for it, or
 * it waited too long, or its card has gone from the page.
 * @param {string} slug
 * @param {number} [now]
 */
export function takeArrival(slug, now = Date.now()) {
  const arrival = waiting.get(slug);
  if (!arrival) return null;
  waiting.delete(slug);
  if (now - arrival.at > ARRIVAL_WAITS_MS || arrival.element.isConnected === false) return null;
  const { left, top, width, height } = arrival.element.getBoundingClientRect();
  return width ? { left, top, width, height } : null;
}

/** The slugs whose card waits for their bubble. */
export const arrivingSlugs = () => [...waiting.keys()];

/**
 * The bubble flying out of its card (`card`, the card's box) into its place, at its own size, fading in: the arrival
 * every new thing makes (arrivals.js), a cross-fade under reduced motion; null when it doesn't play.
 * @param {{ left: number, top: number, width: number, height: number } | null} card
 * @param {Element | null | undefined} bubble
 */
export function flyArrival(card, bubble) {
  if (!card || !bubble) return null;
  const size = bubble.getBoundingClientRect().width || 52;
  return arrive(bubble, arrivalStart(card, size));
}

/**
 * The bubbles drawn: each draft whose card waits and whose bubble is drawn (`bubbleOf(slug)`, its element or null) flies
 * there from its card; one not drawn yet waits for the next time, until it has waited ARRIVAL_WAITS_MS, when it's
 * forgotten (its bubble behind "more", or not the person's), card and all.
 * @param {(slug: string) => Element | null | undefined} bubbleOf
 * @param {number} [now]
 */
export function landArrivals(bubbleOf, now = Date.now()) {
  for (const slug of arrivingSlugs()) {
    const bubble = bubbleOf(slug);
    if (bubble) flyArrival(takeArrival(slug, now), bubble);
    else if (now - waiting.get(slug).at > ARRIVAL_WAITS_MS) waiting.delete(slug);
  }
}

/** The drafts published on this page, by slug: `{ number, at }`, their version's number and when. */
// readable-check: allow module-state - shared resource: every card of a draft and its bubble show the one publish
export const publishedDrafts = reactive({});

/**
 * A draft was published here (its card's Publish, or the preview's): its card says so wherever it shows, and its bubble
 * bursts.
 * @param {string} slug
 * @param {number | string} number the version it became
 * @param {number} [now]
 */
export function notePublished(slug, number, now = Date.now()) {
  publishedDrafts[slug] = { number, at: now };
}

/**
 * Whether `slug`'s bubble bursts now: published a moment ago.
 * @param {string} slug
 * @param {number} [now]
 */
export function bursting(slug, now = Date.now()) {
  const published = publishedDrafts[slug];
  return Boolean(published) && now - published.at < BURST_MS;
}
