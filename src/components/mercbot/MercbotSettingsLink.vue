<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { bridgeApi } from "./pluginsApi.js";
import { saidByServer } from "./accountApi.js";
import MercbotPill from "./MercbotPill.vue";

// Settings → Mercbot account (D-31): link this copy to an account on another Mercbot that connects accounts for it (the
// hub, MERCBOT_HUB_URL), so it can connect Google, Microsoft and GitHub through the hub's apps. The person who linked
// this copy unlinks it, and so can the owners and admins of a home they're in.
const emit = defineEmits(["failure", "notify"]);
const status = ref(null);
// Why the link couldn't be read (the server's refusal, else Mercbot's words): said in the section's place, with Try
// again, and only there.
const loadProblem = ref("");
const name = ref("My Mercbot");
const code = ref("");
const busy = ref(false);
const problem = ref("");
// Unlinking signs out, in every home, every account that connected through the hub.
const confirming = ref(false);
let poll = null;

const hubName = () => String(status.value?.hubUrl || "").replace(/^https?:\/\//u, "");

async function load() {
  loadProblem.value = "";
  try {
    status.value = await bridgeApi.status();
  } catch (error) {
    loadProblem.value = saidByServer(error, "This copy's link couldn't be read.");
  }
}

// While the person approves on the hub, check every few seconds for up to 15 minutes, one check at a time: a tick while
// the hub is still answering the last one is skipped, so two answers never both say it's linked. After 15 minutes it
// stops and says so. Each check calls the hub, and its route takes ten a minute from one address (OUTSIDE_CALLS,
// packages/integrations registerRoutes.js): one every CHECK_EVERY ms stays under it, and a check refused for its pace
// (another tab checking too) waits for the next one. None start once the person has left the section (a link found
// waiting, or a Link answered, after that): nothing would stop them.
const CHECK_EVERY = 7000;
// Set once the person has left the section.
let left = false;
function waitForApproval() {
  if (left) return;
  clearInterval(poll);
  const started = Date.now();
  let checking = false;
  poll = setInterval(async () => {
    if (checking) return;
    if (Date.now() - started > 15 * 60000) {
      clearInterval(poll);
      // The link still waits on the hub's side, so the row keeps Start again for a new one.
      problem.value = "The link wasn't approved in time. Start again.";
      return;
    }
    checking = true;
    try {
      status.value = await bridgeApi.check();
      if (status.value.linked) {
        clearInterval(poll);
        code.value = "";
        emit("notify", "This copy is now linked");
      }
    } catch (error) {
      if (error?.status === 429) return;
      clearInterval(poll);
      problem.value = saidByServer(error, "The link didn't go through. Try again.");
    } finally {
      checking = false;
    }
  }, CHECK_EVERY);
}

/**
 * The hub's approval page, if the hub named a web page: "" for anything else. The tab opens blank, sharing this copy's
 * origin until it leaves, so an address that runs where it opens (javascript:, data:) would run as this copy.
 */
function webPage(address) {
  try {
    const url = new URL(String(address || ""));
    return ["https:", "http:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

async function link() {
  if (busy.value) return;
  busy.value = true;
  problem.value = "";
  // Opened before the request, while the click still counts, so no popup blocker stops it.
  const tab = window.open("", "_blank");
  try {
    const request = await bridgeApi.link(name.value);
    const approveUrl = webPage(request.approveUrl);
    if (!approveUrl) {
      tab?.close();
      problem.value = "The Mercbot to link to sent an address that isn't a web page, so it wasn't opened.";
      return;
    }
    code.value = request.code;
    // The hub's page is another Mercbot's, run by someone else: it gets no hold on this tab.
    if (tab) {
      tab.opener = null;
      tab.location.href = approveUrl;
    }
    status.value = { ...status.value, pending: true };
    waitForApproval();
  } catch (error) {
    tab?.close();
    problem.value = saidByServer(error, "The link didn't start. Try again.");
  } finally {
    busy.value = false;
  }
}

async function unlink() {
  if (busy.value) return;
  busy.value = true;
  problem.value = "";
  try {
    status.value = await bridgeApi.unlink();
    confirming.value = false;
    emit("notify", "This copy is no longer linked");
  } catch (error) {
    problem.value = saidByServer(error, "That didn't work. Try again.");
  } finally {
    busy.value = false;
  }
}

onMounted(async () => {
  await load();
  if (status.value?.pending) waitForApproval();
});
onBeforeUnmount(() => {
  left = true;
  clearInterval(poll);
});
</script>

<template>
  <section v-if="!status">
    <p class="mb-set-group">This copy of Mercbot</p>
    <v-alert v-if="loadProblem" type="error" variant="tonal" density="compact">
      {{ loadProblem }}
      <template #append><v-btn variant="text" size="small" @click="load">Try again</v-btn></template>
    </v-alert>
    <div v-else class="mb-set-card" aria-busy="true" aria-label="Loading this copy's link"><v-skeleton-loader type="list-item-two-line" class="mb-link-set__loading" /></div>
  </section>
  <section v-else>
    <p class="mb-set-group">This copy of Mercbot</p>
    <div class="mb-set-card">
      <div v-if="status.linked" class="mb-set-row" :class="{ 'mb-link-set__confirming': confirming }">
        <span class="mb-set-row__text">
          <span class="mb-set-row__label">Linked to {{ hubName() }} as “{{ status.name }}”</span>
          <span class="mb-set-row__description">Connecting Google, Microsoft or GitHub goes through your account there. Your mail, calendar and files still travel straight between this copy and them.</span>
          <span v-if="!status.canUnlink" class="mb-set-row__description">The person who linked this copy can unlink it, and so can the owners and admins of a home they're in.</span>
        </span>
        <template v-if="status.canUnlink">
          <template v-if="confirming">
            <span class="mb-link-set__confirm">Sign out every account connected through {{ hubName() }}?</span>
            <MercbotPill :disabled="busy" @click="confirming = false">Keep</MercbotPill>
            <MercbotPill v-pending="busy" tone="danger" @click="unlink">Unlink</MercbotPill>
          </template>
          <MercbotPill v-else :disabled="busy" @click="confirming = true">Unlink</MercbotPill>
        </template>
      </div>
      <div v-else-if="!status.hubUrl" class="mb-set-row">
        <span class="mb-set-row__text">
          <span class="mb-set-row__label">Not linked</span>
          <span class="mb-set-row__description">No Mercbot to link to is set up for this copy (MERCBOT_HUB_URL). Connect Google, Microsoft and GitHub with this copy's own apps instead.</span>
        </span>
      </div>
      <template v-else>
        <div class="mb-set-row">
          <span class="mb-set-row__text">
            <span class="mb-set-row__label">Not linked</span>
            <span class="mb-set-row__description">Link this copy to your account on {{ hubName() }} to connect Google, Microsoft and GitHub with one click, without registering any apps yourself.</span>
          </span>
        </div>
        <div v-if="!status.canLink" class="mb-set-row">
          <span class="mb-set-row__description">Whoever runs this copy can link it.</span>
        </div>
        <div v-else class="mb-set-row mb-link-set__form">
          <v-text-field v-model="name" maxlength="80" placeholder="My Mercbot" label="Name for this copy" persistent-placeholder variant="outlined" density="comfortable" hide-details="auto" />
          <MercbotPill v-pending="busy" tone="dark" @click="link">
            {{ status.pending ? "Start again" : "Link" }}
          </MercbotPill>
        </div>
        <p v-if="status.pending" class="mb-set-row mb-link-set__waiting">
          Approve the link in the tab that opened, signed in to your account on {{ hubName() }}.
          <template v-if="code"> Check that it shows the code <strong>{{ code }}</strong>.</template>
        </p>
      </template>
    </div>
    <p v-if="problem" class="mb-link-set__problem" role="alert">{{ problem }}</p>
  </section>
</template>

<style scoped>
.mb-link-set__loading {
  background: transparent;
}

.mb-link-set__form {
  align-items: center;
  gap: 10px;
  padding-top: 12px;
  padding-bottom: 12px;
}

.mb-link-set__form > .v-input {
  flex: 1;
  min-width: 0;
}

.mb-link-set__waiting {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* Asking before unlinking: the row's words keep their width, and the question and its buttons go on the line below. */
.mb-link-set__confirming {
  flex-wrap: wrap;
}

.mb-link-set__confirming .mb-set-row__text {
  flex-basis: 100%;
}

.mb-link-set__confirm {
  flex: auto;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-link-set__problem {
  margin: 10px 0 0;
  font-size: 13px;
  color: rgb(var(--v-theme-error));
}
</style>
