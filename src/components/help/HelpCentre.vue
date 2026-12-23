<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import MarkdownIt from "markdown-it";
import iconUrl from "../../../favicon.svg";
import index from "../../../help/index.json";
import added from "../../../help/extensions.json";
import { closestElement } from "@/browser.js";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import extensions from "@/components/mercbot/extensions.js";
import MercbotPill from "@/components/mercbot/MercbotPill.vue";
import { helpGroups } from "./helpGroups.js";
import { searchHelp, searchablePage } from "./helpSearch.js";

// Mercbot's help centre: public, at /help. Pages are Markdown files in help/, in the
// order of help/index.json, then the pages a copy built on Mercbot adds (help/extensions.json, helpGroups.js). Grouped
// navigation at the left, the page in the middle, its outline at the right, and search over every page at the top.
// Each page can be copied for an AI assistant or read as plain text, beside any tools such a copy adds (extensions.js).
const paths = usePaths();
const SOURCES = import.meta.glob("../../../help/*.md", { query: "?raw", import: "default" });
const source = (slug) => SOURCES[`../../../help/${slug}.md`];
// Only the pages whose Markdown is there are listed.
const GROUPS = helpGroups(index, added).map((group) => ({ ...group, pages: group.pages.filter((page) => source(page.slug)) }));
const PAGES = GROUPS.flatMap((group) => group.pages.map((page) => ({ ...page, group: group.name })));

const route = useRoute();
const router = useRouter();
const slug = computed(() => String(route.params.slug || PAGES[0]?.slug || ""));
const page = computed(() => PAGES.find((entry) => entry.slug === slug.value) || null);
const raw = ref("");
const plain = ref(false);
// "done" for a moment after Copy for AI, or "failed" when the browser refused the copy.
const copied = ref("");
let copiedReset = null;

// Headings get ids from their words, so the outline and links can point at them.
const markdown = new MarkdownIt({ html: false, linkify: true, typographer: true });
const idOf = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/gu, "");
markdown.renderer.rules.heading_open = (tokens, at, options, env, self) => {
  tokens[at].attrSet("id", idOf(tokens[at + 1].content));
  return self.renderToken(tokens, at, options);
};
// A table wider than a phone scrolls in its own box, so the page never scrolls sideways.
markdown.renderer.rules.table_open = () => "<div class=\"mb-help__table\"><table>\n";
markdown.renderer.rules.table_close = () => "</table>\n</div>\n";
// Code may break after its own punctuation (an underscore, a dot, a slash, a colon, an equals sign), so a long name
// fits a phone, a table's narrow cell too, without being cut inside a word (APP_PUBLIC_URL, never APP_PUBLI C_URL).
markdown.renderer.rules.code_inline = (tokens, at, options, env, self) =>
  `<code${self.renderAttrs(tokens[at])}>${markdown.utils.escapeHtml(tokens[at].content).replace(/([_./:=])(?=[^\s])/gu, "$1<wbr>")}</code>`;
const tokens = computed(() => markdown.parse(raw.value.replace(/^# .*\n/u, ""), {}));
const html = computed(() => markdown.renderer.render(tokens.value, markdown.options, {}));
// The outline names each heading as the page draws it: code without its backticks, quotes curled as in the text; its
// id is the heading's, made from its Markdown.
const outline = computed(() => tokens.value.flatMap((token, at) => (token.type === "heading_open" && ["h2", "h3"].includes(token.tag)
  ? [{ level: Number(token.tag[1]), text: tokens.value[at + 1].children.map((child) => child.content).join(""), id: idOf(tokens.value[at + 1].content) }]
  : [])));

// The tab's title goes back to what it was when leaving the help centre without a reload, and Copy for AI's wait goes too.
const titleBefore = document.title;
onBeforeUnmount(() => {
  document.title = titleBefore;
  clearTimeout(copiedReset);
});
// A page's text that can't be read (the connection dropped, a new release replaced the files) says so, with Try again.
// While it's read, the page shows its text's shape under its title, never the page before's text.
const pageFailed = ref(false);
const reading = ref(false);
async function readPage() {
  const opened = slug.value;
  plain.value = false;
  pageFailed.value = false;
  reading.value = true;
  raw.value = "";
  let text = "";
  try {
    text = page.value ? await source(page.value.slug)() : "";
  } catch {
    if (opened === slug.value) {
      reading.value = false;
      pageFailed.value = true;
    }
    return;
  }
  // A page left before its text came is no longer shown: the one opened since has its own.
  if (opened !== slug.value) return;
  reading.value = false;
  raw.value = text;
  document.title = page.value ? `${page.value.title} · Mercbot help` : "Mercbot help";
  await nextTick();
  if (route.hash) document.getElementById(route.hash.slice(1))?.scrollIntoView();
  else window.scrollTo(0, 0);
}
watch(slug, readPage, { immediate: true });

// Links between help pages stay in the help centre without reloading.
function follow(event) {
  const link = closestElement(event.target, "a");
  const href = link?.getAttribute("href") || "";
  if (href.startsWith("/help")) {
    event.preventDefault();
    router.push(href);
  }
}

async function copyForAi() {
  try {
    await navigator.clipboard.writeText(`${raw.value}\n\nSource: ${window.location.origin}/help/${slug.value}\n`);
    copied.value = "done";
  } catch {
    copied.value = "failed";
  }
  // Pressed again, it says so for 2 seconds from this press.
  clearTimeout(copiedReset);
  copiedReset = setTimeout(() => { copied.value = ""; }, 2000);
}

// Search over every page (helpSearch.js): titles count most, then headings, then the text, with a snippet. The pages are
// read the first time something is typed; when they can't be (the connection dropped, a new release replaced them) the
// search says so, and what's typed next reads them again. They're kept as read (shallow): a search only reads them. An
// address's ?q= is its search to begin with (the search palette's way on when nothing in Mercbot matched).
const query = ref(typeof route.query?.q === "string" ? route.query.q : "");
const everything = shallowRef(null);
const searchFailed = ref(false);
let readingPages = false;
watch(query, async (words) => {
  if (!words.trim() || everything.value || readingPages) return;
  readingPages = true;
  searchFailed.value = false;
  try {
    everything.value = await Promise.all(PAGES.map(async (entry) => searchablePage({ ...entry, text: await source(entry.slug)() })));
  } catch {
    searchFailed.value = true;
  } finally {
    readingPages = false;
  }
}, { immediate: true });
const results = computed(() => searchHelp(query.value, everything.value));
// A search that found nothing says so and offers a way on: the questions and answers and the page for common problems.
const WAYS_ON = ["faq", "troubleshooting"].map((wayOn) => PAGES.find((entry) => entry.slug === wayOn)).filter(Boolean);
const nothingFound = computed(() => (everything.value && query.value.trim() && !results.value.length
  ? `Nothing matches “${query.value.trim()}”. These pages may help:` : ""));
// What the list offers, and the keyboard goes through: the results, or the ways on when there are none.
const offered = computed(() => (nothingFound.value ? WAYS_ON : results.value));
function open(entry) {
  query.value = "";
  router.push(paths.page(`/${entry.slug}`));
}

// The keyboard's way through the results, as a combobox's: Down and Up choose one (the first to begin with), Enter
// opens it and Escape clears the search.
const active = ref(0);
watch(query, () => { active.value = 0; });
function searchKey(event) {
  if (event.key === "Escape") {
    query.value = "";
    return;
  }
  if (!offered.value.length) return;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    active.value = Math.min(Math.max(active.value + step, 0), offered.value.length - 1);
  } else if (event.key === "Enter") {
    event.preventDefault();
    open(offered.value[Math.min(active.value, offered.value.length - 1)]);
  }
}
const resultId = (entry) => `mb-help-result-${entry.slug}`;
</script>

<template>
  <div class="mb-help">
    <header class="mb-help__bar">
      <router-link :to="paths.page('/')" class="mb-help__brand"><img :src="iconUrl" alt="" width="28" height="28"> <span class="mb-help__brand-name">Mercbot help</span></router-link>
      <div class="mb-help__search">
        <div class="mb-help__search-box">
          <v-text-field
            v-model="query"
            type="search"
            role="combobox"
            placeholder="Search the help centre"
            aria-label="Search the help centre"
            aria-autocomplete="list"
            aria-controls="mb-help-results"
            :aria-expanded="Boolean(query.trim())"
            :aria-activedescendant="offered[active] ? resultId(offered[active]) : undefined"
            @keydown="searchKey"
            prepend-inner-icon="$search" variant="outlined" density="comfortable" hide-details
          />
        </div>
        <ul v-if="query.trim()" id="mb-help-results" class="mb-help__results" role="listbox" aria-label="Help pages found">
          <li v-if="nothingFound" class="mb-help__no-results" role="status">{{ nothingFound }}</li>
          <li
            v-for="(entry, at) in offered"
            :id="resultId(entry)"
            :key="entry.slug"
            role="option"
            :aria-selected="at === active"
            :class="{ 'mb-help__result--active': at === active }"
            @mousedown.prevent="open(entry)"
          >
            <strong>{{ entry.title }}</strong>
            <span>{{ entry.snippet }}</span>
          </li>
          <li v-if="!everything && !searchFailed" class="mb-help__no-results" role="status">Searching…</li>
          <li v-else-if="searchFailed" class="mb-help__no-results" role="alert">The help pages couldn't load. Type again to try again.</li>
        </ul>
      </div>
      <MercbotPill tone="dark" class="mb-help__app" :to="paths.page('/', { surface: 'start' })">Open Mercbot</MercbotPill>
    </header>
    <div class="mb-help__body">
      <nav class="mb-help__nav" aria-label="Help pages">
        <section v-for="group in GROUPS" :key="group.name">
          <p class="mb-help__group">{{ group.name }}</p>
          <router-link
            v-for="entry in group.pages"
            :key="entry.slug"
            :to="paths.page(`/${entry.slug}`)"
            class="mb-help__link"
            :aria-current="entry.slug === slug ? 'page' : undefined"
          >
            {{ entry.title }}
          </router-link>
        </section>
      </nav>
      <main class="mb-help__page">
        <template v-if="page">
          <p class="mb-help__crumb">{{ page.group }}</p>
          <h1 class="mb-help__title">{{ page.title }}</h1>
          <div class="mb-help__tools">
            <MercbotPill @click="copyForAi"><v-icon icon="$contentCopy" size="16" /> {{ { done: "Copied", failed: "Couldn't copy" }[copied] || "Copy for AI" }}</MercbotPill>
            <MercbotPill :aria-pressed="plain" @click="plain = !plain"><v-icon icon="$article" size="16" /> {{ plain ? "Formatted" : "Plain text" }}</MercbotPill>
            <component :is="tool.component" v-for="(tool, at) in extensions.helpPageTools" :key="at" :page="page" />
          </div>
          <v-alert v-if="pageFailed" type="error" variant="tonal" density="compact">
            This help page couldn't load. Check the connection and try again.
            <template #append><v-btn variant="text" size="small" @click="readPage">Try again</v-btn></template>
          </v-alert>
          <v-skeleton-loader v-else-if="reading" type="paragraph@3" class="mb-help__loading" aria-busy="true" aria-label="Loading the page" />
          <pre v-else-if="plain" class="mb-help__plain">{{ raw }}</pre>
          <!-- eslint-disable-next-line vue/no-v-html -- the help centre's own Markdown, rendered without HTML -->
          <article v-else class="mb-help__article" @click="follow" v-html="html" />
        </template>
        <p v-else class="mb-help__missing">There's no help page here. <router-link :to="paths.page('/')">Start at the beginning</router-link>.</p>
      </main>
      <aside v-if="page && !plain && outline.length" class="mb-help__outline" aria-label="On this page">
        <p class="mb-help__group">On this page</p>
        <a v-for="item in outline" :key="item.id" :href="`#${item.id}`" class="mb-help__outline-link" :class="{ 'mb-help__outline-link--sub': item.level === 3 }">{{ item.text }}</a>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.mb-help {
  min-height: 100vh;
  background: rgb(var(--v-theme-background));
  color: rgb(var(--v-theme-on-surface));
}

/* The focus ring (docs/ui-style.md, section 10) on every link and button, the page's own Markdown links too. */
.mb-help :deep(:is(a, button):focus-visible) {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-help__bar {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 24px;
  height: 60px;
  padding: 0 24px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
  background: rgb(var(--v-theme-background));
}

.mb-help__brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: inherit;
  font-size: 15px;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
}

.mb-help__brand img {
  border-radius: 8px;
}

.mb-help__search {
  position: relative;
  flex: 1;
  min-width: 0;
  max-width: 520px;
}

.mb-help__search-box {
  width: 100%;
}

/* Under the search field (comfortable: 48px tall), 4px below it as every search's results are. */
.mb-help__results {
  position: absolute;
  top: 52px;
  left: 0;
  right: 0;
  margin: 0;
  padding: 6px;
  list-style: none;
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
  box-shadow: var(--mb-shadow-popover);
}

.mb-help__results li {
  display: flex;
  flex-direction: column;
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 18px;
  cursor: pointer;
}

.mb-help__results li:hover,
.mb-help__results .mb-help__result--active {
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-help__results span {
  overflow: hidden;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-help__results .mb-help__no-results {
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: default;
}

/* Open Mercbot is the dark pill (MercbotPill, docs/ui-style.md, section 6), at the bar's end. */
.mb-help__app {
  margin-left: auto;
  white-space: nowrap;
}

.mb-help__body {
  display: grid;
  grid-template-columns: 250px minmax(0, 1fr) 210px;
  gap: 32px;
  max-width: 1280px;
  margin: 0 auto;
  padding: 0 24px;
}

.mb-help__nav,
.mb-help__outline {
  position: sticky;
  top: 60px;
  align-self: start;
  max-height: calc(100vh - 60px);
  overflow-y: auto;
  padding: 24px 0;
}

.mb-help__group {
  margin: 16px 0 6px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-help__link {
  display: block;
  padding: 6px 10px;
  border-radius: 8px;
  color: inherit;
  font-size: 13px;
  line-height: 18px;
  text-decoration: none;
}

.mb-help__link:hover {
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-help__link[aria-current="page"] {
  background: rgb(var(--v-theme-surface-variant));
  font-weight: 600;
}

.mb-help__page {
  min-width: 0;
  padding: 32px 0 96px;
}

.mb-help__crumb {
  margin: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* The type scale (docs/ui-style.md, section 2): a page's title 22px, a section's 18px, a part's 15px, all at 600, and
   the text at 14px/22px as a bot's reply reads. */
.mb-help__title {
  margin: 4px 0 14px;
  font-size: 22px;
  line-height: 28px;
  font-weight: 600;
}

.mb-help__tools {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 24px;
}

.mb-help__loading {
  background: transparent;
}

.mb-help__plain {
  white-space: pre-wrap;
  font-size: 13px;
  line-height: 20px;
}

.mb-help__article {
  font-size: 14px;
  line-height: 22px;
}

.mb-help__article :deep(h2) {
  margin: 32px 0 8px;
  font-size: 18px;
  font-weight: 600;
  line-height: 24px;
  scroll-margin-top: 76px;
}

.mb-help__article :deep(h3) {
  margin: 24px 0 6px;
  font-size: 15px;
  font-weight: 600;
  line-height: 20px;
  scroll-margin-top: 76px;
}

.mb-help__article :deep(p),
.mb-help__article :deep(ul),
.mb-help__article :deep(ol) {
  margin: 0 0 14px;
}

.mb-help__article :deep(li) {
  margin-bottom: 4px;
}

.mb-help__article :deep(a) {
  color: rgb(var(--v-theme-link));
}

.mb-help__article :deep(code) {
  padding: 1px 4px;
  border-radius: 4px;
  background: rgb(var(--v-theme-surface-variant));
  font-size: 12px;
}

/* Code breaks after its own punctuation (the <wbr> the page's Markdown puts there), so a table of settings fits a phone's
   width rather than scrolling sideways with its cells cut off at the edge, where axe can't decide their contrast either;
   a word too long for its line still breaks rather than overflow. */
.mb-help__article :deep(:is(p, li, td, th) code) {
  overflow-wrap: break-word;
}

/* A command on lines of its own (a fenced block, such as the installer's) keeps its line breaks and wraps inside its
   block, a long address where it must, so a phone never scrolls sideways and none of it is cut off at a scroller's edge;
   copied, it is still one line. */
.mb-help__article :deep(pre) {
  margin: 0 0 14px;
  padding: 10px 12px;
  border-radius: 8px;
  background: rgb(var(--v-theme-surface-variant));
  white-space: pre-wrap;
  overflow-wrap: break-word;
}

.mb-help__article :deep(pre code) {
  padding: 0;
  background: none;
}

/* A quote, as a bot's reply draws one (docs/ui-style.md, section 6, rich text): a 2px rule at its left. */
.mb-help__article :deep(blockquote) {
  margin: 0 0 14px;
  padding-left: 12px;
  border-left: 2px solid rgb(var(--v-theme-outline-variant));
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-help__article :deep(blockquote p:last-child) {
  margin-bottom: 0;
}

.mb-help__article :deep(.mb-help__table) {
  margin: 0 0 18px;
  overflow-x: auto;
}

.mb-help__article :deep(table) {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  line-height: 18px;
}

.mb-help__article :deep(th),
.mb-help__article :deep(td) {
  padding: 8px 10px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  text-align: left;
  vertical-align: top;
}

.mb-help__article :deep(th) {
  background: rgb(var(--v-theme-surface-variant));
  font-weight: 600;
}

.mb-help__outline-link {
  display: block;
  padding: 3px 0;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
  line-height: 18px;
  text-decoration: none;
}

.mb-help__outline-link--sub {
  padding-left: 12px;
}

.mb-help__outline-link:hover {
  color: rgb(var(--v-theme-on-surface));
}

.mb-help__missing {
  margin-top: 48px;
}

@media (max-width: 1100px) {
  .mb-help__body {
    grid-template-columns: 230px minmax(0, 1fr);
  }

  .mb-help__outline {
    display: none;
  }
}

@media (max-width: 599px) {
  .mb-help__body {
    grid-template-columns: minmax(0, 1fr);
  }

  /* Open Mercbot stays: help opens in a tab of its own, where a phone has no Back to Mercbot. The brand shows its
     picture alone, its name kept for a screen reader, so the search still fits beside it. */
  .mb-help__bar {
    gap: 12px;
    padding: 0 16px;
  }

  .mb-help__brand-name {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* The page comes first, and the list of pages after it. */
  .mb-help__page {
    order: -1;
    padding-bottom: 32px;
  }

  .mb-help__nav {
    position: static;
    max-height: none;
    padding-top: 0;
    border-top: 1px solid rgb(var(--v-theme-outline-variant));
  }
}
</style>
