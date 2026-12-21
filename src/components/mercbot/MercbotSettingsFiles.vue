<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { saidByServer } from "./accountApi.js";
import { storageApi } from "./filesApi.js";
import { useHomes } from "./homesApi.js";
import MercbotSettingsSelect from "./MercbotSettingsSelect.vue";
import MercbotPill from "./MercbotPill.vue";
import { driveNotices, keptIn, moveGoing, moveProgress, spaceLine } from "./storageNotices.js";

// Settings → File storage (D-26, D-36, D-80): where the home keeps its bots' files. Mercbot's own storage,
// a Google Drive account connected in Connect accounts (Mercbot makes a folder named after the home at the top of that
// Drive, moves the home's files into it, and Files shows only it), or the home's own WebDAV storage such as Nextcloud, which Mercbot checks before
// saving. Choosing another place moves all the home's files there first, with its progress here,
// which owners and admins can cancel; files that can't be read where they are can be left there.
// Owners and admins choose; members see the choice. A Drive that needs signing in again says so,
// with Sign in again for whoever can, and that what hadn't reached it is kept a day (D-317). Opening it has Mercbot look at the Drive: its space, and
// Mercbot's folder put in the bin or deleted, with Choose again (a new folder in the same Drive).
// A copy built on Mercbot can turn WebDAV storage off (D-208; the route answers `webdav: false`): the home's own storage
// isn't offered then, and a home already on it sees it as where its files are, no longer offered, with nothing to change.
// While it's read, the choices' shape shows; a read that failed says so in place, with Try again.
// What a server keeps of a Drive that needs signing in again (D-317): the bots' changes not yet sent, for a day.
const SIGNED_OUT_WAIT = "Changes the bots made that hadn't reached Drive yet are kept for 24 hours after it signed out, then lost.";
const emit = defineEmits(["failure", "notify", "connect"]);
const current = ref(null);
const kind = ref("mercbot");
const url = ref("");
const user = ref("");
const password = ref("");
const vendor = ref("other");
const driveAccount = ref("");
const saving = ref(false);
const problem = ref("");
// Why where the files are kept couldn't be read (the server's refusal, else Mercbot's words), said with Try again.
const loadProblem = ref("");
// The choice whose files can't be read where they are now, offered to save without them.
const withoutFiles = ref(null);
const { current: home, manages: manager, load } = useHomes();
// The folder Mercbot makes in a Google Drive for this home, named as driveStorage.js `prepare` names it.
const driveFolder = computed(() => {
  const name = String(home.value?.name || "").trim();
  return name ? `Mercbot – ${name}`.slice(0, 200) : "Mercbot";
});

// While the home's files move, this rereads where they are every 2 seconds, until the move ends or the page closes, and
// says how it ended.
const move = computed(() => current.value?.move || null);
const moving = computed(() => moveGoing(current.value));
let following = null;
let closed = false;
function follow() {
  clearTimeout(following);
  if (!moving.value || closed) return;
  following = setTimeout(async () => {
    try {
      show(await storageApi.get());
      // Once it ended in a Google Drive, Mercbot looks at its folder and space there, as when this page opens.
      if (!moving.value && current.value?.kind === "drive") show(await storageApi.get({ fresh: true }));
    } catch {
      // Tried again on the next round.
    }
    const ended = moving.value ? null : move.value;
    if (ended?.status === "done") emit("notify", `This home's files are now kept ${keptIn(ended.to)}`);
    if (ended?.status === "cancelled") emit("notify", `Move cancelled. This home's files are still kept ${keptIn(ended.from)}`);
    follow();
  }, 2000);
}
onBeforeUnmount(() => {
  closed = true;
  clearTimeout(following);
});

const webdavOffered = computed(() => current.value?.webdav !== false);
// Another place chosen than where the files are: its Save moves every file, and says so.
const movesFiles = computed(() => Boolean(current.value) && (kind.value !== current.value.kind ||
  (kind.value === "drive" && Boolean(current.value.accountId) && driveAccount.value !== current.value.accountId)));
const savedDrive = computed(() => (current.value?.kind === "drive" ? current.value : null));
const notices = computed(() => driveNotices(savedDrive.value, "settings"));
// The person's own Google Drive accounts and the home's; the saved one too when it's someone else's.
const driveOptions = computed(() => {
  const options = (current.value?.driveAccounts || []).map((account) => ({ value: account.id, label: account.label }));
  const saved = savedDrive.value;
  if (saved && !options.some((option) => option.value === saved.accountId)) options.unshift({ value: saved.accountId, label: saved.account, hint: "In use" });
  return options;
});

function show(storage) {
  const wasMoving = moving.value;
  current.value = storage;
  if (!wasMoving && moving.value) follow();
  kind.value = storage.kind;
  url.value = storage.url || "";
  user.value = storage.user || "";
  vendor.value = storage.vendor || "other";
  password.value = "";
  driveAccount.value = storage.accountId || storage.driveAccounts?.[0]?.id || "";
}

const CHOSEN = {
  mercbot: "This home's files are now kept on Mercbot",
  drive: "This home's files are now kept in Google Drive",
  webdav: "This home's files are now kept in its own storage"
};

function choice() {
  if (kind.value === "mercbot") return { kind: "mercbot" };
  if (kind.value === "drive") return { kind: "drive", accountId: driveAccount.value };
  return { kind: "webdav", url: url.value, user: user.value, password: password.value, vendor: vendor.value };
}

async function read() {
  loadProblem.value = "";
  try {
    const [storage] = await Promise.all([storageApi.get({ fresh: true }), load()]);
    show(storage);
  } catch (error) {
    loadProblem.value = saidByServer(error, "Where this home keeps its files didn't load.");
  }
}
onMounted(read);

// The same Google Drive again: Mercbot makes a new folder there, as the one it had is in the bin (the files move to
// the new folder) or deleted (nothing to move).
function chooseAgain() {
  if (saving.value) return undefined;
  kind.value = "drive";
  driveAccount.value = savedDrive.value.accountId;
  return save(savedDrive.value.folderState === "missing" ? { ...choice(), withoutFiles: true } : choice());
}

async function save(chosen = choice()) {
  if (saving.value) return;
  saving.value = true;
  problem.value = "";
  withoutFiles.value = null;
  try {
    show(await storageApi.choose(chosen));
    emit("notify", moving.value ? `Moving this home's files to ${move.value.to.label}` : CHOSEN[chosen.kind]);
  } catch (error) {
    problem.value = saidByServer(error, "That didn't work. Try again.");
    if (error?.code === "files_storage_source_unreadable") withoutFiles.value = { ...chosen, withoutFiles: true };
  } finally {
    saving.value = false;
  }
}

// Cancel says it's cancelling as soon as it's pressed, and is sent once: a second press while it's on its way does
// nothing (v-pending keeps the button's focus).
const cancelling = ref(false);
async function cancelMove() {
  if (cancelling.value) return;
  cancelling.value = true;
  try {
    show(await storageApi.cancelMove());
  } catch (error) {
    emit("failure", error);
  } finally {
    cancelling.value = false;
  }
}
</script>

<template>
  <section v-if="!current && loadProblem">
    <p class="mb-set-group">Where this home keeps its files</p>
    <v-alert type="error" variant="tonal" density="compact">
      {{ loadProblem }}
      <template #append><v-btn variant="text" size="small" @click="read">Try again</v-btn></template>
    </v-alert>
  </section>
  <section v-else-if="!current" aria-busy="true">
    <p class="mb-set-group">Where this home keeps its files</p>
    <div class="mb-set-card">
      <v-skeleton-loader type="list-item-two-line@3" aria-hidden="true" />
    </div>
  </section>
  <section v-else>
    <p class="mb-set-group">Where this home keeps its files</p>
    <div v-if="moving" class="mb-files-set__move" role="status">
      <span class="mb-set-row__text">
        <span class="mb-set-row__label">Moving this home's files from {{ move.from.label }} to {{ move.to.label }}</span>
        <span class="mb-set-row__description">{{ moveProgress(move) }} Until it's done they're read-only, and the bots say so.</span>
      </span>
      <MercbotPill v-if="manager && move.status === 'running'" v-pending="cancelling" @click="cancelMove">
        {{ cancelling || move.cancelling ? "Cancelling…" : "Cancel" }}
      </MercbotPill>
    </div>
    <div v-else-if="move?.status === 'failed'" class="mb-files-set__drive-notice" role="alert">
      <span>The move to {{ move.to.label }} stopped: {{ move.error }} This home's files are still kept {{ keptIn(move.from) }}, as they were.</span>
    </div>
    <fieldset class="mb-set-card mb-files-set__card" :disabled="!manager || moving">
      <label class="mb-set-row mb-files-set__choice">
        <v-radio v-model="kind" color="link" value="mercbot" :disabled="!manager || moving" />
        <span class="mb-set-row__text">
          <span class="mb-set-row__label">On Mercbot</span>
          <span class="mb-set-row__description">Mercbot keeps the bots' files for you.</span>
        </span>
      </label>
      <label class="mb-set-row mb-files-set__choice">
        <v-radio v-model="kind" color="link" value="drive" :disabled="!manager || moving" />
        <span class="mb-set-row__text">
          <span class="mb-set-row__label">In Google Drive</span>
          <span class="mb-set-row__description">Mercbot makes a folder named “{{ driveFolder }}” at the top of that Drive and moves this home's files into it. Files shows only that folder; the rest of your Drive stays as it is.</span>
        </span>
      </label>
      <div v-if="kind === 'drive'" class="mb-set-row mb-files-set__form">
        <template v-if="driveOptions.length">
          <div class="mb-files-set__drive">
            <span>Account</span>
            <MercbotSettingsSelect v-model="driveAccount" :options="driveOptions" label="Google Drive account" :width="280" />
          </div>
          <p v-if="savedDrive" class="mb-files-set__note">In the folder “{{ savedDrive.folder }}” of {{ savedDrive.account }}'s Google Drive. {{ spaceLine(savedDrive.space) }}</p>
        </template>
        <p v-else class="mb-files-set__note">
          No Google Drive account is connected yet.
          <button type="button" class="mb-files-set__link" @click="emit('connect', 'google-drive')">Connect Google Drive</button>
        </p>
      </div>
      <label v-if="webdavOffered || current.kind === 'webdav'" class="mb-set-row mb-files-set__choice">
        <v-radio v-model="kind" color="link" value="webdav" :disabled="!manager || moving" />
        <span class="mb-set-row__text">
          <span class="mb-set-row__label">In the home's own storage</span>
          <span v-if="webdavOffered" class="mb-set-row__description">Nextcloud or any storage with a WebDAV address. The bots' files live there, in a Mercbot folder.</span>
          <span v-else class="mb-set-row__description">This copy of Mercbot no longer offers it. The files stay there until you choose another place.</span>
        </span>
      </label>
      <div v-if="kind === 'webdav' && webdavOffered" class="mb-set-row mb-files-set__form">
        <v-text-field v-model="url" placeholder="https://cloud.example.com/remote.php/dav/files/you/" autocomplete="url" :disabled="!manager || moving" label="Address" persistent-placeholder variant="outlined" density="comfortable" hide-details="auto" />
        <div class="mb-files-set__pair">
          <v-text-field v-model="user" autocomplete="username" :disabled="!manager || moving" label="Username" variant="outlined" density="comfortable" hide-details="auto" />
          <v-text-field v-model="password" type="password" autocomplete="new-password" :placeholder="current.kind === 'webdav' ? 'Saved' : ''" :disabled="!manager || moving" label="Password" persistent-placeholder variant="outlined" density="comfortable" hide-details="auto" />
        </div>
        <label class="mb-files-set__check">
          <v-checkbox-btn v-model="vendor" color="link" true-value="nextcloud" false-value="other" :disabled="!manager || moving" /> It's Nextcloud
        </label>
      </div>
    </fieldset>
    <div v-if="savedDrive && !savedDrive.signedIn" class="mb-files-set__signed-out" role="alert">
      <span>
        {{ savedDrive.gone
          ? "The Google Drive account this home's files were kept in was removed. Choose where to keep them."
          : `Google Drive (${savedDrive.account}) needs signing in again. The files are safe there; the bots can't use them until then. ${SIGNED_OUT_WAIT}` }}
      </span>
      <MercbotPill v-if="savedDrive.canSignIn" tone="dark" @click="emit('connect', 'google-drive')">Sign in again</MercbotPill>
      <span v-else-if="!savedDrive.gone" class="mb-files-set__note">Ask whoever connected it to sign in again in Connect accounts.</span>
    </div>
    <div v-for="notice in notices" :key="notice.key" class="mb-files-set__drive-notice" role="alert">
      <span>{{ notice.text }}</span>
      <MercbotPill v-if="manager && notice.key !== 'space'" tone="dark" :aria-disabled="saving ? 'true' : undefined" @click="chooseAgain">Choose again</MercbotPill>
    </div>
    <div v-if="problem" class="mb-files-set__problem" role="alert">
      <span>{{ problem }}</span>
      <MercbotPill v-if="withoutFiles" :aria-disabled="saving ? 'true' : undefined" @click="save(withoutFiles)">Switch without the files</MercbotPill>
    </div>
    <p v-if="!manager" class="mb-files-set__note mb-files-set__note--alone">The home's owners and admins choose this.</p>
    <div v-else class="mb-files-set__actions">
      <span class="mb-files-set__note">Saving another place moves all this home's files there, replacing what's in it.</span>
      <MercbotPill
        tone="dark"
        :disabled="moving || (kind === 'drive' && !driveAccount) || (kind === 'webdav' && !webdavOffered)"
        :aria-disabled="saving ? 'true' : undefined"
        @click="save()"
      >
        {{ saving ? "Checking…" : movesFiles ? "Save and move the files" : "Save" }}
      </MercbotPill>
    </div>
  </section>
</template>

<style scoped>
.mb-files-set__card {
  min-width: 0;
  margin-top: 0;
  margin-inline: 0;
  padding: 0;
}

.mb-files-set__card:disabled {
  opacity: 0.7;
}

.mb-files-set__note--alone {
  display: block;
  margin: 12px 0 0;
}

.mb-files-set__choice {
  gap: 12px;
  cursor: pointer;
}

/* Vuetify's radio keeps its own size, the choice's words beside it. */
.mb-files-set__choice > .v-selection-control,
.mb-files-set__check > .v-selection-control {
  flex: none;
}

.mb-files-set__form {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  padding-top: 12px;
  padding-bottom: 12px;
}

.mb-files-set__pair {
  display: flex;
  gap: 10px;
}

.mb-files-set__pair > * {
  flex: 1;
  min-width: 0;
}

.mb-files-set__drive {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
}

.mb-files-set__link {
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  color: rgb(var(--v-theme-link));
  text-decoration: underline;
  cursor: pointer;
}

.mb-files-set__signed-out,
.mb-files-set__drive-notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(var(--v-theme-error), 0.08);
  font-size: 13px;
}

.mb-files-set__check {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.mb-files-set__problem {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 10px 0 0;
  font-size: 13px;
  color: rgb(var(--v-theme-error));
}

.mb-files-set__move {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  padding: 12px;
  border-radius: 12px;
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
}

.mb-files-set__actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 12px;
}

.mb-files-set__note {
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
