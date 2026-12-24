<script setup>
import { onMounted, ref } from "vue";
import { appFetch } from "@jskit-ai/http-runtime/client";
import { serverUrl } from "@/components/mercbot/serverUrl.js";
import { useShellWebErrorRuntime } from "@jskit-ai/shell-web/client/error";
import { saidByServer } from "./accountApi.js";
import { checkPageItem, previewUrl } from "./filesApi.js";
import { renderRichText } from "./richText.js";
import MercbotPill from "./MercbotPill.vue";

// An old Markdown page, as it was before pages were HTML (D-74): shown as a document,
// with checklist items as boxes the person ticks; each tick is saved into the page. Lines in a document's shape show
// until its text comes; one that can't be shown says why in the server's words, or in plain ones when nothing (or a
// gateway's page) answered or the server failed on its side, never its hidden failure ("Internal server error."), and
// then offers Try again, which reads it again; a refusal stays as it is.
const props = defineProps({
  botId: { type: String, required: true },
  // The chat whose page this is (its folder, /files/chat), or null for a bot's own or the home's.
  chatId: { type: String, default: null },
  path: { type: String, required: true }
});
const html = ref("");
const problem = ref("");
const loaded = ref(false);
const again = ref(false);
const UNREACHABLE = "This page can't be shown right now.";
const errorRuntime = useShellWebErrorRuntime();

/** The page's preview as the server answered it ({ text } or { error }), or null when nothing answered. */
async function preview() {
  try {
    const response = await appFetch(serverUrl(previewUrl(props.botId, props.path, props.chatId)), { credentials: "include" });
    // A refusal's page that isn't JSON (a gateway's) still has its status; an answered page must be.
    const body = response.ok ? await response.json() : await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, body: body || {} };
  } catch {
    return null;
  }
}

/** A checklist item's words without its Markdown: emphasis and code marks dropped, a link as its text. */
const plainWords = (item) => item.replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1").replace(/[*_`~]/gu, "").replace(/\s+/gu, " ").trim();
const escapeAttribute = (words) => words.replaceAll("&", "&amp;").replaceAll("\"", "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

async function load() {
  problem.value = "";
  again.value = false;
  loaded.value = false;
  const answer = await preview();
  loaded.value = true;
  // Why it can't be shown, by the shared rule: the server's refusal as it said it, else what didn't happen and why
  // (Mercbot's side, with the answer's reference, or no answer), with Try again for those.
  const { ok, status, body } = answer || { status: 0, body: {} };
  if (!ok) {
    const message = typeof body.error === "string" ? body.error.trim() : "";
    const failedThere = !answer || status >= 500;
    problem.value = saidByServer({ status, code: body.code, message, details: body.details }, failedThere ? UNREACHABLE : "This page can't be shown.");
    again.value = failedThere;
    return;
  }
  try {
    // Checklist items become real boxes that remember being ticked: each carries its line number, and is named by its
    // item's plain words ("Done: Buy milk"), so a screen reader says which one it's on. A box's mark carries this read's
    // own random word, so one written in the page itself (in a link's title, in its words) is never a box: it stays
    // words, and the page can't put a box or markup of its own anywhere (security pass).
    const box = `box-${Array.from(crypto.getRandomValues(new Uint32Array(2)), (part) => part.toString(36)).join("")}`;
    const names = new Map();
    const text = String(body.text || "").split("\n")
      .map((line, index) => line.replace(/^(\s*[-*]) \[( |x|X)\] (.*)$/u, (match, bullet, mark, item) => {
        names.set(String(index), plainWords(item));
        return `${bullet} ⟦${box}:${index}:${mark.trim() ? 1 : 0}⟧ ${item}`;
      }))
      .join("\n");
    html.value = renderRichText(text).replace(new RegExp(`⟦${box}:(\\d+):([01])⟧`, "gu"), (match, line, checked) => {
      const item = names.get(line);
      return `<input type="checkbox" class="mb-md-page__box" data-line="${line}"${checked === "1" ? " checked" : ""} aria-label="${escapeAttribute(item ? `Done: ${item}` : "Done")}">`;
    });
  } catch {
    problem.value = UNREACHABLE;
  }
}

async function toggle(event) {
  const box = event.target;
  if (!(box instanceof HTMLInputElement) || !box.dataset.line) return;
  try {
    await checkPageItem(props.botId, props.path, Number(box.dataset.line), box.checked, props.chatId);
  } catch (error) {
    // The box goes back as it was, and the person hears why through the action feedback, which doesn't move the page.
    box.checked = !box.checked;
    const message = saidByServer(error, "That tick didn't save. Try again.");
    errorRuntime.report({ source: "mercbot.page", message, cause: error, intent: "action-feedback", severity: "error" });
  }
}

onMounted(load);
</script>

<template>
  <div v-if="problem" class="mb-md-page__problem">
    <p>{{ problem }}</p>
    <MercbotPill v-if="again" @click="load">Try again</MercbotPill>
  </div>
  <div v-else-if="!loaded" class="mb-md-page__loading" aria-busy="true" aria-label="Loading the page">
    <v-skeleton-loader type="heading, paragraph, paragraph" />
  </div>
  <!-- eslint-disable-next-line vue/no-v-html -- markdown-it escapes raw HTML (html: false) -->
  <v-theme-provider v-else theme="light" with-background tag="article" class="mb-md-page" @change="toggle"><div class="mb-rich" v-html="html" /></v-theme-provider>
</template>

<style scoped>
.mb-md-page {
  padding: 32px 40px;
  color: rgb(var(--v-theme-on-surface));
}

.mb-md-page :deep(h1) {
  margin: 0 0 12px;
  font-size: 22px;
  line-height: 28px;
}

.mb-md-page :deep(h2) {
  margin: 24px 0 8px;
  font-size: 18px;
}

.mb-md-page :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 8px 0 16px;
}

.mb-md-page :deep(th),
.mb-md-page :deep(td) {
  padding: 6px 10px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  text-align: left;
}

.mb-md-page :deep(th) {
  background: rgb(var(--v-theme-surface-container));
}

.mb-md-page :deep(li:has(> .mb-md-page__box)) {
  list-style: none;
  margin-left: -18px;
}

.mb-md-page :deep(.mb-md-page__box) {
  width: 16px;
  height: 16px;
  margin: 0 8px 0 0;
  vertical-align: -3px;
  accent-color: rgb(var(--v-theme-link));
  cursor: pointer;
}

.mb-md-page__loading {
  padding: 32px 40px;
}

.mb-md-page__problem {
  padding: 24px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
}

.mb-md-page__problem p {
  margin: 0 0 12px;
}

@media (max-width: 599px) {
  .mb-md-page {
    padding: 20px 16px;
  }
}
</style>
