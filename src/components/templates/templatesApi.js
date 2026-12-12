import { httpClient as client } from "@/components/mercbot/httpClient.js";

// The public bot template gallery and template pages: no sign-in needed.

// The gallery's read on its way: the parts of a page that ask for it in the same moment (Add bots' picker and its
// ready-made sets, opened together; a template draft's tags) share it, one request; one asking after it answered reads
// it again.
// readable-check: allow module-state - shared resource: the page's one gallery read on its way, which every part asking for it in that moment shares
let galleryRead = null;

export const templatesApi = {
  gallery: () => (galleryRead ||= client.request("/api/templates").finally(() => { galleryRead = null; })),
  template: (slug) => client.request(`/api/templates/${encodeURIComponent(slug)}`)
};

/** A day (YYYY-MM-DD) in the person's own way of writing dates, the same day wherever they are: a date, read in UTC. */
export const dayText = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// A template's badge (D-43, D-79): the day its end-to-end check last passed for the template as it is now, or an
// honest "Not tested yet". The server decides which; `tested` is that day or null.
export const testedBadge = (template) => (template.tested ? `Tested ${dayText(template.tested)}` : "Not tested yet");

// What the badge means, for its tooltip and for screen readers.
export const testedMeaning = (template) => (template.tested
  ? "The Mercbot team checked this bot end to end: it gets to work on what you ask, asks only what it needs, and makes no routine and sends nothing without a yes."
  : "The Mercbot team hasn't checked this bot end to end since it or Mercbot last changed.");
