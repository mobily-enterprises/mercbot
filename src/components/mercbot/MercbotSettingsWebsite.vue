<script setup>
import { computed, onMounted, ref } from "vue";
import { errorText } from "@/components/apps/appsApi.js";
import { saidByServer } from "./accountApi.js";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import MercbotPill from "./MercbotPill.vue";
import { websitesApi } from "./websitesApi.js";

// Settings → Website (D-84): the home's own website, where people publish the pages bots write. Pages are uploaded to a
// folder on this computer that a web server already serves, or to S3-compatible storage, and the website's address is
// where that place is served. Mercbot checks the folder or the bucket before saving. The storage's keys are never
// shown again: left empty, the saved ones stay. Owners and admins set it up; members see it. Only the people who run
// this copy are offered a folder on its computer. While it's read, the form's shape shows; a read that failed says so in
// place, with Try again.
const emit = defineEmits(["failure", "notify"]);
const current = ref(null);
const canManage = ref(false);
const canUseFolder = ref(false);
const kind = ref("folder");
const baseUrl = ref("");
const folder = ref("");
const endpoint = ref("");
const region = ref("");
const bucket = ref("");
const prefix = ref("");
const accessKeyId = ref("");
const secretAccessKey = ref("");
const saving = ref(false);
const problem = ref("");
const removing = ref(false);
// Remove website on its way: a second press while it runs sends nothing more.
const unsetting = ref(false);
// Why the website's settings couldn't be read (the server's refusal, else Mercbot's words), said with Try again.
const loadProblem = ref("");

const saved = computed(() => current.value?.website || null);

function show(answer) {
  current.value = answer;
  canManage.value = answer.canManage === true;
  canUseFolder.value = answer.canUseFolder === true;
  const website = answer.website || {};
  kind.value = website.kind || (canUseFolder.value ? "folder" : "s3");
  baseUrl.value = website.baseUrl || "";
  folder.value = website.folder || "";
  endpoint.value = website.endpoint || "";
  region.value = website.region || "";
  bucket.value = website.bucket || "";
  prefix.value = website.prefix || "";
  accessKeyId.value = "";
  secretAccessKey.value = "";
}

async function read() {
  loadProblem.value = "";
  try {
    show(await websitesApi.get());
  } catch (error) {
    loadProblem.value = saidByServer(error, "The website's settings didn't load.");
  }
}
onMounted(read);

function entered() {
  const place = kind.value === "folder"
    ? { folder: folder.value }
    : { endpoint: endpoint.value, region: region.value, bucket: bucket.value, prefix: prefix.value, accessKeyId: accessKeyId.value, secretAccessKey: secretAccessKey.value };
  return { kind: kind.value, baseUrl: baseUrl.value, ...place };
}

async function save() {
  if (saving.value) return;
  saving.value = true;
  problem.value = "";
  try {
    show(await websitesApi.save(entered()));
    emit("notify", "Website saved");
  } catch (error) {
    problem.value = errorText(error, "That didn't work. Try again.");
  } finally {
    saving.value = false;
  }
}

// Remove website: asked first when no page is published on it; while pages are, nothing to ask, as the server refuses
// it and its sentence names the pages and where each is unpublished.
function askRemove() {
  if (unsetting.value) return undefined;
  if (saved.value?.hasPages) return remove();
  removing.value = true;
  return undefined;
}

async function remove() {
  if (unsetting.value) return;
  unsetting.value = true;
  problem.value = "";
  try {
    show(await websitesApi.remove());
    emit("notify", "Website removed");
  } catch (error) {
    problem.value = errorText(error, "That didn't work. Try again.");
  } finally {
    unsetting.value = false;
  }
}
</script>

<template>
  <section v-if="!current && loadProblem">
    <p class="mb-set-group">Where this home's pages are published</p>
    <v-alert type="error" variant="tonal" density="compact">
      {{ loadProblem }}
      <template #append><v-btn variant="text" size="small" @click="read">Try again</v-btn></template>
    </v-alert>
  </section>
  <section v-else-if="!current" aria-busy="true">
    <p class="mb-set-group">Where this home's pages are published</p>
    <div class="mb-set-card">
      <v-skeleton-loader type="list-item-two-line@3" aria-hidden="true" />
    </div>
  </section>
  <section v-else>
    <p class="mb-set-group">Where this home's pages are published</p>
    <fieldset class="mb-set-card mb-site-set__card" :disabled="!canManage || saving">
      <label v-if="canUseFolder || saved?.kind === 'folder'" class="mb-set-row mb-site-set__choice">
        <v-radio v-model="kind" color="link" value="folder" :disabled="!canUseFolder || !canManage || saving" />
        <span class="mb-set-row__text">
          <span class="mb-set-row__label">A folder on this computer</span>
          <span class="mb-set-row__description">A folder a web server already serves. Each page goes in a folder of its own there.</span>
        </span>
      </label>
      <div v-if="kind === 'folder'" class="mb-set-row mb-site-set__form">
        <v-text-field v-model="folder" placeholder="/var/www/html/pages" autocomplete="off" spellcheck="false" :disabled="!canManage || saving" label="Folder" persistent-placeholder variant="outlined" density="comfortable" hide-details="auto" />
      </div>
      <label class="mb-set-row mb-site-set__choice">
        <v-radio v-model="kind" color="link" value="s3" :disabled="!canManage || saving" />
        <span class="mb-set-row__text">
          <span class="mb-set-row__label">S3-compatible storage</span>
          <span class="mb-set-row__description">Amazon S3, Cloudflare R2, Backblaze B2, MinIO and the like. Each page goes in a folder of its own in the bucket.</span>
        </span>
      </label>
      <div v-if="kind === 's3'" class="mb-set-row mb-site-set__form">
        <v-text-field v-model="endpoint" placeholder="Empty for Amazon S3" autocomplete="off" spellcheck="false" :disabled="!canManage || saving" label="Endpoint" persistent-placeholder variant="outlined" density="comfortable" hide-details="auto" />
        <div class="mb-site-set__pair">
          <v-text-field v-model="bucket" autocomplete="off" spellcheck="false" :disabled="!canManage || saving" label="Bucket" variant="outlined" density="comfortable" hide-details="auto" />
          <v-text-field v-model="region" placeholder="us-east-1" autocomplete="off" spellcheck="false" :disabled="!canManage || saving" label="Region" persistent-placeholder variant="outlined" density="comfortable" hide-details="auto" />
        </div>
        <v-text-field v-model="prefix" placeholder="pages" autocomplete="off" spellcheck="false" :disabled="!canManage || saving" label="Folder in the bucket (optional)" persistent-placeholder variant="outlined" density="comfortable" hide-details="auto" />
        <div class="mb-site-set__pair">
          <v-text-field v-model="accessKeyId" :placeholder="saved?.hasKeys ? 'Saved' : ''" autocomplete="off" spellcheck="false" :disabled="!canManage || saving" label="Access key" persistent-placeholder variant="outlined" density="comfortable" hide-details="auto" />
          <v-text-field v-model="secretAccessKey" type="password" :placeholder="saved?.hasKeys ? 'Saved' : ''" autocomplete="new-password" :disabled="!canManage || saving" label="Secret" persistent-placeholder variant="outlined" density="comfortable" hide-details="auto" />
        </div>
      </div>
      <div class="mb-set-row mb-site-set__form">
        <v-text-field v-model="baseUrl" placeholder="https://example.com/pages/" autocomplete="url" spellcheck="false" :disabled="!canManage || saving" label="Its address on the web" persistent-placeholder variant="outlined" density="comfortable" hide-details="auto" />
        <span class="mb-site-set__note">Where the web server serves that place. A page goes at this address followed by its name.</span>
      </div>
    </fieldset>
    <p v-if="problem" class="mb-site-set__problem" role="alert">{{ problem }}</p>
    <p v-if="!canManage" class="mb-site-set__note mb-site-set__note--alone">The home's owners and admins set this up.</p>
    <div v-else class="mb-site-set__actions">
      <MercbotPill v-if="saved" :disabled="saving" :aria-disabled="unsetting ? 'true' : undefined" @click="askRemove">
        {{ unsetting ? "Removing…" : "Remove website" }}
      </MercbotPill>
      <span v-else class="mb-site-set__note">Publishing a page puts it on the internet, for anyone.</span>
      <MercbotPill tone="dark" :aria-disabled="saving ? 'true' : undefined" @click="save">
        {{ saving ? "Checking…" : "Save" }}
      </MercbotPill>
    </div>
    <MercbotConfirmDialog
      v-model="removing"
      title="Remove this website?"
      text="Mercbot forgets where it publishes pages. You can set it up again at any time."
      confirm-label="Remove"
      @confirm="remove"
    />
  </section>
</template>

<style scoped>
.mb-site-set__card {
  min-width: 0;
  margin-top: 0;
  margin-inline: 0;
  padding: 0;
}

.mb-site-set__card:disabled {
  opacity: 0.7;
}

.mb-site-set__choice {
  gap: 12px;
  cursor: pointer;
}

/* Vuetify's radio keeps its own size, the choice's words beside it. */
.mb-site-set__choice > .v-selection-control {
  flex: none;
}

.mb-site-set__form {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  padding-top: 12px;
  padding-bottom: 12px;
}

.mb-site-set__pair {
  display: flex;
  gap: 10px;
}

.mb-site-set__pair > * {
  flex: 1;
  min-width: 0;
}

.mb-site-set__problem {
  margin: 10px 0 0;
  font-size: 13px;
  color: rgb(var(--v-theme-error));
}

.mb-site-set__actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 12px;
}

.mb-site-set__note {
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-site-set__note--alone {
  display: block;
  margin: 12px 0 0;
}
</style>
