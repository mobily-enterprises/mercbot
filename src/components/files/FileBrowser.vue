<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useDisplay } from "vuetify";
import { useShellWebErrorRuntime } from "@jskit-ai/shell-web/client/error";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import MercbotAvatar from "@/components/mercbot/MercbotAvatar.vue";
import MercbotConfirmDialog from "@/components/mercbot/MercbotConfirmDialog.vue";
import MercbotDialogFrame from "@/components/mercbot/MercbotDialogFrame.vue";
import MercbotMenu from "@/components/mercbot/MercbotMenu.vue";
import MercbotPill from "@/components/mercbot/MercbotPill.vue";
import { fileKind, fileUrl, filesApi, formatSize, sendToFolder, storageApi } from "@/components/mercbot/filesApi.js";
import { saidByServer } from "@/components/mercbot/accountApi.js";
import UploadCard from "@/components/apps/UploadCard.vue";
import MercbotPlacePicker from "./MercbotPlacePicker.vue";
import { ARCHIVED_NOTE, LOCKED_NOTE, PLACE_SEARCH_PAUSE_MS, dropLabel, dropMode, nameOf, onMac, parentOf, pickerLabel, startFolder, useFilePlaces, useFolderListing, usePlaceSearch } from "./filePlaces.js";
import { useFileTransfer } from "./useFileTransfer.js";

// A file opened loads its viewer as it first opens, not with the folder (Speed pass).
const MercbotFileViewer = defineAsyncComponent(() => import("@/components/mercbot/MercbotFileViewer.vue"));

// The one file browser (D-47, D-112 R6): on the left every place the person can open (the chat it was opened from,
// Home files, each bot's files, the rooms and chats), on the right one folder of the place chosen, with open,
// download, upload, new folder, rename, Copy to…, Move to… and delete. Rows drag onto a place: a move, or a copy with
// Ctrl (⌥ on a Mac) held. Where it's narrow (a phone), the places are a picker at the top. It opens at the bot's files on
// a bot's card, at the chat's in a chat's details, and at Home files on the Files page.
const props = defineProps({
  // The chat it's opened from (its row), whose folder it lists first, or null.
  chat: { type: Object, default: null },
  // The bot whose card it's on: it opens at that bot's files, and the chat's folder is reached through it.
  botId: { type: String, default: null },
  refreshKey: { type: [String, Number], default: 0 },
  // The home's Files page: the place and folder open are in the address (?place=<key>&folder=<path>), so a reload,
  // Back or a shared link comes back to them.
  addressed: { type: Boolean, default: false }
});

const errorRuntime = useShellWebErrorRuntime();
// A refusal in the server's own words; a dropped connection or a failure the server keeps to itself in the fallback's.
const report = (error, fallback) => {
  errorRuntime.report({ source: "mercbot.files", message: saidByServer(error, fallback), cause: error, intent: "action-feedback", severity: "error" });
};
/** Said in the shared snackbar: what was done, and where, with an `action` such as Open to go there. */
const say = (message, action = null) => {
  errorRuntime.report({ source: "mercbot.files", message, intent: "action-feedback", severity: "success", ...(action ? { action } : {}) });
};
const chatBotId = () => props.botId ?? (props.chat?.bots?.[0]?.botId == null ? null : String(props.chat.bots[0].botId));
const { places, more: morePlaces, searching, problem: placesProblem, load: loadPlaces, search: searchPlaces } = useFilePlaces({
  chat: () => props.chat,
  chatBotId
});
const { at, current, failure, crumbs, go, reload } = useFolderListing();
const { question, asking, busy: moving, confirm, confirmLabel, transfer } = useFileTransfer({ report });

const place = computed(() => at.value?.item || null);
// Older chats than the newest the places list are found by name, on the server, as the person types.
const placeSearch = usePlaceSearch(searchPlaces);
const searchable = computed(() => morePlaces.value || Boolean(searching.value));
const groups = computed(() => [
  { title: "", items: (places.value || []).filter((item) => item.group === "here" || item.group === "home") },
  { title: "Bots", items: (places.value || []).filter((item) => item.group === "bots") },
  { title: "Rooms and chats", items: (places.value || []).filter((item) => item.group === "chats") }
].filter((group) => group.items.length));

// A home whose files are in Google Drive that needs signing in again (D-80): "can" for whoever can sign it in again
// (Sign in again opens Connect apps on Google Drive, in the shell), "ask" for everyone else.
const signIn = ref("");
const route = useRoute();
const paths = usePaths();
const signInLink = computed(() => ({ path: paths.page("/"), query: { ...route.query, connect: "google-drive" } }));
// Only the latest folder read's answer applies: an older one answering late never shows.
let signInRead = 0;
watch(failure, (error) => {
  const read = ++signInRead;
  signIn.value = "";
  if (error?.code !== "files_storage_sign_in_again") return;
  storageApi.get().then((storage) => {
    if (read === signInRead) signIn.value = storage.canSignIn ? "can" : "ask";
  }, () => {});
});

// Narrow (a phone, or a narrow details panel): the places are a picker at the top.
const display = useDisplay();
const root = ref(null);
const width = ref(null);
const narrow = computed(() => (width.value === null ? display.xs.value : width.value < 600));
let observer = null;

function openPlace(key) {
  const item = (places.value || []).find((entry) => entry.key === key);
  if (item) go(item);
}

// The place and folder the address names (the Files page), or none: a folder outside its place's own is its root.
function addressedStart() {
  const query = props.addressed ? route?.query || {} : {};
  const item = typeof query.place === "string" ? (places.value || []).find((entry) => entry.key === query.place) : null;
  if (!item) return null;
  const folder = typeof query.folder === "string" && (query.folder === item.root || query.folder.startsWith(`${item.root}/`)) ? query.folder : item.root;
  return { item, folder };
}

async function openStart() {
  if (props.addressed && typeof route?.query?.place === "string") {
    // A chat older than the newest the places list is read with them, so its address opens it, not Home files.
    const chat = /^chat:(\d+)$/u.exec(route.query.place);
    await loadPlaces(chat ? chat[1] : "");
    const named = addressedStart();
    if (named) return go(named.item, named.folder);
    return openPlace("home");
  }
  // The start place's folder is asked for alongside the places, not once they've come: one wait before it shows, not two.
  const first = startFolder({ botId: props.botId, chat: props.chat, chatBotId: chatBotId() });
  const firstListing = filesApi.list(first.botId, first.folder, first.chat);
  firstListing.catch(() => {});
  await loadPlaces();
  const item = (places.value || []).find((entry) => entry.key === first.key);
  if (!item) openPlace("home");
  else if (item.botId === first.botId && item.root === first.folder && item.chat === first.chat) go(item, item.root, firstListing);
  else go(item);
}

// The places are read as it starts, then it opens at its start place.
openStart();
// On the Files page the address follows the place and folder open, in place.
const router = props.addressed ? useRouter() : null;
watch(at, (open) => {
  if (!router || !open || !route) return;
  const { place: _place, folder: _folder, ...rest } = route.query;
  const query = { ...rest, place: open.item.key, ...(open.folder === open.item.root ? {} : { folder: open.folder }) };
  if (route.query.place !== query.place || route.query.folder !== query.folder) router.replace({ query });
});
onMounted(() => {
  if (typeof ResizeObserver !== "function" || !root.value) return;
  observer = new ResizeObserver(([entry]) => { width.value = entry.contentRect.width; });
  observer.observe(root.value);
});
onBeforeUnmount(() => {
  if (observer) observer.disconnect();
});
watch(() => props.refreshKey, reload);

const busy = ref(false);
const viewing = ref(null);
const deleting = ref(null);
const deleteOpen = ref(false);
const dialog = reactive({ open: false, mode: "", entry: null, name: "", error: "" });
// The dialog's button says what it does.
const dialogAction = computed(() => (dialog.mode === "folder" ? "Make folder" : "Rename"));
const picker = reactive({ open: false, mode: "copy", from: null, path: "" });
const uploadInput = ref(null);
const entries = computed(() => current.value?.entries || []);
// Find: the folder's files and folders whose name has the letters typed; a new folder starts unfiltered. A folder read
// whole (no older files left out) is narrowed here at once. One the server listed only the newest 300 of is searched
// on the server, in the whole folder, once the person pauses typing (PLACE_SEARCH_PAUSE_MS), so an old file is found
// and "Nothing matches" is true; meanwhile the matches among the newest show. Only the latest search's answer counts.
const filter = ref("");
// The same place's same folder read again (a reload, a chat's news) keeps what was typed.
watch(at, (open, before) => {
  if (open?.item.key !== before?.item.key || open?.folder !== before?.folder) filter.value = "";
});
const words = computed(() => filter.value.trim().toLowerCase());
const wholeFolder = computed(() => Boolean(current.value) && !current.value.left && !current.value.partial);
const matchesHere = computed(() => entries.value.filter((entry) => nameOf(entry.path).toLowerCase().includes(words.value)));
// The server's answer for the words typed in the folder open ({ words, listing } or { words, failed }), or null.
const searched = shallowRef(null);
let searchTimer = null;
let searchRead = 0;
watch([words, current], ([typed, listing]) => {
  clearTimeout(searchTimer);
  const read = ++searchRead;
  searched.value = null;
  if (!typed || !listing || wholeFolder.value) return;
  const { item, folder } = at.value;
  searchTimer = setTimeout(async () => {
    try {
      const found = await filesApi.list(item.botId, folder, item.chat, typed);
      if (read === searchRead) searched.value = { words: typed, listing: found };
    } catch (error) {
      if (read === searchRead) searched.value = { words: typed, failed: error };
    }
  }, PLACE_SEARCH_PAUSE_MS);
});
onBeforeUnmount(() => clearTimeout(searchTimer));
const shownEntries = computed(() => {
  if (!words.value) return entries.value;
  return searched.value?.listing ? searched.value.listing.entries : matchesHere.value;
});
const filterEmpty = computed(() => {
  const typed = filter.value.trim();
  if (!typed || !entries.value.length || shownEntries.value.length) return "";
  if (searched.value?.failed) return `The whole folder couldn't be searched just now; nothing among its newest 300 matches “${typed}”.`;
  return wholeFolder.value || searched.value ? `Nothing in this folder matches “${typed}”.` : "";
});
const failureText = computed(() => saidByServer(failure.value, "The files couldn't load."));
// Whether new files can go in the place open: never Database files (D-130) or an archived chat.
const takesFiles = computed(() => Boolean(place.value) && !place.value.locked && !place.value.archived);
// In the viewer's own locale (none named), as every date Mercbot shows.
const when = (iso) => {
  const date = new Date(iso);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
};

// A change, then the folder read again; one that failed is said in the shared snackbar, unless `said` says it where it
// belongs (answering true).
async function act(work, fallback, said = () => false) {
  busy.value = true;
  try {
    await work();
    await reload();
    return true;
  } catch (error) {
    if (!said(error)) report(error, fallback);
    return false;
  } finally {
    busy.value = false;
  }
}

function open(entry) {
  if (entry.folder) go(place.value, entry.path);
  else viewing.value = { path: entry.path, name: nameOf(entry.path) };
}

// Files going up (the person, 28 Nov): a card each, one at a time, with how much has gone and Cancel; one that didn't
// keeps its card with why, Try again and Remove. The folder is read once they've all gone, not after each.
const uploads = ref([]);
let uploadId = 0;
let sendingUploads = false;
function uploadChosen(event) {
  const chosen = [...(event.target.files || [])];
  event.target.value = "";
  const item = place.value;
  const folder = at.value?.folder;
  if (!chosen.length || !item) return;
  for (const file of chosen) uploads.value.push({ id: ++uploadId, file, item, folder, going: false, percent: null, problem: "", stop: null });
  sendUploads();
}
async function sendUploads() {
  if (sendingUploads) return;
  sendingUploads = true;
  let sent = 0;
  let lastSent = null;
  try {
    const waiting = () => uploads.value.find((upload) => !upload.going && !upload.problem);
    for (let upload = waiting(); upload; upload = waiting()) {
      Object.assign(upload, { going: true, percent: null, stop: new AbortController() });
      try {
        await sendToFolder(upload.item.botId, upload.file, upload.folder, upload.item.chat, {
          onProgress: (percent) => (upload.percent = percent),
          signal: upload.stop.signal
        });
        uploads.value = uploads.value.filter((entry) => entry !== upload);
        sent += 1;
        lastSent = upload;
      } catch (error) {
        // The server's refusal as it said it (a size limit), plain words for a failure it kept to itself, and the
        // upload's own for a Cancel or a lost connection.
        const problem = error?.cancelled ? "Cancelled." : error?.status ? saidByServer(error, "That file didn't upload.") : error?.message;
        Object.assign(upload, { problem: problem || "That file didn't upload." });
      } finally {
        Object.assign(upload, { going: false, stop: null });
      }
    }
  } finally {
    sendingUploads = false;
  }
  if (!sent) return;
  // Said once they've all gone: how many, or the one by name, and where.
  const { item, folder, file } = lastSent;
  const where = folder && folder !== item.root ? `${nameOf(folder)} in ${pickerLabel(item)}` : pickerLabel(item);
  say(`Uploaded ${sent === 1 ? file.name : `${sent} files`} to ${where}.`);
  await reload().catch((error) => report(error, "The folder didn't load."));
}
function retryUpload(upload) {
  upload.problem = "";
  sendUploads();
}
const removeUpload = (upload) => (uploads.value = uploads.value.filter((entry) => entry !== upload));

function startDialog(mode, entry = null) {
  Object.assign(dialog, { open: true, mode, entry, error: "", name: entry ? nameOf(entry.path) : "" });
}
async function saveDialog() {
  // Enter again while it's being made or renamed sends nothing more.
  if (busy.value) return;
  const name = dialog.name.trim();
  if (!name || name.includes("/")) {
    dialog.error = "Give it a name without slashes.";
    return;
  }
  const item = place.value;
  // A name the server turned down (one already there) is said under the field it's typed in, the dialog kept open.
  const besideName = (fallback) => (error) => {
    if (!(error?.status >= 400 && error?.status < 500)) return false;
    dialog.error = saidByServer(error, fallback);
    return true;
  };
  dialog.error = "";
  const done = dialog.mode === "folder"
    ? await act(() => filesApi.makeFolder(item.botId, `${at.value.folder}/${name}`, item.chat), "The folder couldn't be made.", besideName("The folder couldn't be made."))
    : await act(() => filesApi.move(item.botId, dialog.entry.path, `${parentOf(dialog.entry.path)}/${name}`, item.chat), "That couldn't be renamed.", besideName("That couldn't be renamed."));
  if (done) dialog.open = false;
}

function askDelete(entry) {
  deleting.value = entry;
  deleteOpen.value = true;
}
async function confirmDelete() {
  const item = place.value;
  await act(() => filesApi.remove(item.botId, deleting.value.path, item.chat), "That couldn't be deleted.");
}

// Copy to… and Move to…: the place picker, then the transfer (with the question first when it widens who sees it).
function startPicker(mode, entry) {
  Object.assign(picker, { open: true, mode, from: place.value, path: entry.path });
}
// Where a copy or move went, as a sentence names it: a folder in a place, or the place itself for its own folder.
const whereTo = ({ to, folder }) => (folder === to.root ? to.title : `${nameOf(folder)} in ${to.title}`);
async function send(request) {
  if (!(await transfer(request))) return;
  await reload();
  // A copy, or a move to another folder, shows nothing new here: it says what went where, with Open to go there.
  const done = request.mode === "copy" ? "Copied" : "Moved";
  say(`${done} ${nameOf(request.path)} to ${whereTo(request)}.`, { label: "Open", handler: () => go(request.to, request.folder) });
}
const picked = ({ to, folder }) => send({ mode: picker.mode, from: picker.from, path: picker.path, to, folder });

function menuFor(entry) {
  const item = place.value;
  // A file's download address is "" inside a phone app until its signed link comes (serverAddress.js): no Download
  // meanwhile, never a link to "".
  const download = entry.folder ? "" : fileUrl(item.botId, entry.path, { chat: item.chat });
  const reading = [
    { title: "Open", action: () => open(entry) },
    ...(download ? [{ title: "Download", href: download }] : [])
  ];
  // Database files are opened and copied out, never changed by hand (D-130); so is an archived chat, which is
  // read-only (the transfer route refuses a move out of it).
  if (item.locked || item.archived) return [...reading, { title: "Copy to…", action: () => startPicker("copy", entry) }];
  return [
    ...reading,
    { title: "Rename", action: () => startDialog("rename", entry) },
    { title: "Copy to…", action: () => startPicker("copy", entry) },
    { title: "Move to…", action: () => startPicker("move", entry) },
    { title: "Delete", action: () => askDelete(entry) }
  ];
}

// Dragging a row onto a place: what it'll do shows on the place, and the drop runs the same transfer as the menu.
const mac = onMac();
const dragging = ref(null);
const over = ref(null);
function startDrag(event, entry) {
  dragging.value = { from: place.value, path: entry.path };
  event.dataTransfer.effectAllowed = "copyMove";
  event.dataTransfer.setData("text/plain", nameOf(entry.path));
}
// A file dragged out of Database files or an archived chat is copied, never moved; nothing is dropped into them.
const dragMode = (event, from) => (from?.locked || from?.archived ? "copy" : dropMode(event, mac));
function dragOver(event, item) {
  if (!dragging.value || item.archived || item.locked) return;
  event.preventDefault();
  const mode = dragMode(event, dragging.value.from);
  event.dataTransfer.dropEffect = mode;
  // The browser repeats dragover while the pointer rests on a place; only a new place or mode redraws the browser.
  if (over.value?.key !== item.key || over.value?.mode !== mode) over.value = { key: item.key, mode };
}
function dragLeave(item) {
  if (over.value?.key === item.key) over.value = null;
}
function drop(event, item) {
  const dragged = dragging.value;
  dragging.value = null;
  over.value = null;
  if (!dragged || item.archived || item.locked) return;
  event.preventDefault();
  send({ mode: dragMode(event, dragged.from), from: dragged.from, path: dragged.path, to: item, folder: item.root });
}
function endDrag() {
  dragging.value = null;
  over.value = null;
}
</script>

<template>
  <div ref="root" class="mb-files" :class="{ 'mb-files--narrow': narrow }">
    <v-alert v-if="placesProblem" class="mb-files__problem" type="error" variant="tonal" density="compact" role="alert">
      {{ placesProblem }}
      <template #append><v-btn size="small" variant="text" @click="openStart">Try again</v-btn></template>
    </v-alert>
    <v-skeleton-loader v-else-if="!places" type="list-item@3" class="mb-files__skeleton" />
    <template v-else>
      <v-text-field
        v-if="narrow && searchable"
        v-model="placeSearch"
        label="Find a room or chat"
        prepend-inner-icon="$search"
        variant="outlined"
        density="compact"
        hide-details
        clearable
      />
      <!-- readable-check: allow selection-field - data: the places this browser already read, by key -->
      <v-select
        v-if="narrow"
        :model-value="place?.key"
        :items="places"
        :item-title="pickerLabel"
        item-value="key"
        label="Place"
        variant="outlined"
        density="comfortable"
        hide-details
        class="mb-files__place-picker"
        @update:model-value="openPlace"
      />
      <nav v-else class="mb-files__places" aria-label="Places">
        <v-text-field
          v-if="searchable"
          v-model="placeSearch"
          label="Find a room or chat"
          prepend-inner-icon="$search"
          variant="outlined"
          density="compact"
          hide-details
          clearable
        />
        <div v-for="group in groups" :key="group.title" class="mb-files__group">
          <p v-if="group.title" class="mb-files__group-title">{{ group.title }}</p>
          <button
            v-for="item in group.items"
            :key="item.key"
            type="button"
            class="mb-files__place"
            :class="{ 'mb-files__place--here': item.key === place?.key, 'mb-files__place--over': over?.key === item.key }"
            :aria-current="item.key === place?.key ? 'true' : undefined"
            :title="item.archived ? `${item.label} (archived)` : item.label"
            @click="go(item)"
            @dragover="dragOver($event, item)"
            @dragleave="dragLeave(item)"
            @drop="drop($event, item)"
          >
            <MercbotAvatar v-if="item.bot" :bot="item.bot" :size="20" still />
            <v-icon v-else :icon="item.icon" size="18" class="mb-files__icon" />
            <span class="mb-files__place-name">{{ over?.key === item.key ? dropLabel(over.mode, item) : item.label }}</span>
          </button>
        </div>
      </nav>

      <section v-if="place" class="mb-files__section" :aria-label="pickerLabel(place)">
        <div class="mb-files__head">
          <nav class="mb-files__crumbs" :aria-label="`${pickerLabel(place)} folders`">
            <template v-for="(crumb, index) in crumbs" :key="crumb.path">
              <v-icon v-if="index" icon="$chevronRight" size="14" class="mb-files__crumb-sep" />
              <button type="button" class="mb-files__crumb" :class="{ 'mb-files__crumb--here': crumb.path === at.folder }" :aria-current="crumb.path === at.folder ? 'location' : undefined" @click="go(place, crumb.path)">{{ crumb.label }}</button>
            </template>
          </nav>
          <v-btn v-if="!place.locked" prepend-icon="$createNewFolder" size="small" variant="text" class="mb-files__tool" :disabled="place.archived" :loading="busy" :aria-label="`New folder in ${pickerLabel(place)}`" @click="startDialog('folder')">New folder</v-btn>
          <v-btn v-if="!place.locked" prepend-icon="$uploadArrow" size="small" variant="text" class="mb-files__tool" :disabled="place.archived" :loading="busy" :aria-label="`Upload to ${pickerLabel(place)}`" @click="uploadInput.click()">Upload</v-btn>
        </div>
        <ul v-if="uploads.length" class="mb-files__uploads" aria-label="Files going up">
          <li v-for="upload in uploads" :key="upload.id">
            <UploadCard
              :name="upload.file.name"
              :size="upload.file.size"
              :going="upload.going"
              :percent="upload.percent"
              :problem="upload.problem"
              @cancel="upload.stop?.abort()"
              @retry="retryUpload(upload)"
              @remove="removeUpload(upload)"
            />
          </li>
        </ul>
        <p v-if="place.archived" class="mb-files__empty">{{ ARCHIVED_NOTE }}</p>
        <p v-if="place.locked" class="mb-files__empty" data-testid="files-locked-note">{{ LOCKED_NOTE }}</p>
        <v-alert v-if="failure" class="mb-files__problem" type="error" variant="tonal" density="compact" role="alert">
          {{ failureText }}
          <template v-if="signIn === 'ask'">Ask whoever connected it to sign in again in Connect apps.</template>
          <template v-if="signIn !== 'ask'" #append>
            <v-btn v-if="signIn === 'can'" size="small" variant="text" class="mb-files__sign-in" :to="signInLink">Sign in again</v-btn>
            <v-btn v-else size="small" variant="text" @click="reload">Try again</v-btn>
          </template>
        </v-alert>
        <v-skeleton-loader v-else-if="!current" type="list-item@3" class="mb-files__skeleton" />
        <p v-else-if="!entries.length" class="mb-files__empty">
          {{ at.folder === place.root ? "Nothing here yet." : "This folder is empty." }}
          <template v-if="takesFiles">
            {{ at.folder === place.root ? "Upload files or make a folder to keep them here." : "Upload files to keep them here." }}
            <v-btn size="small" variant="text" prepend-icon="$uploadArrow" @click="uploadInput.click()">Upload files</v-btn>
          </template>
        </p>
        <template v-else>
          <v-text-field v-model="filter" type="search" class="mb-files__filter" :placeholder="`Find in ${crumbs.at(-1)?.label || pickerLabel(place)}`" :aria-label="`Find in ${crumbs.at(-1)?.label || pickerLabel(place)}`" prepend-inner-icon="$search" variant="outlined" density="compact" hide-details />
          <p v-if="filterEmpty" class="mb-files__empty" role="status">{{ filterEmpty }}</p>
          <ul class="mb-files__list">
            <li v-for="entry in shownEntries" :key="entry.path" class="mb-files__row" :draggable="!narrow" @dragstart="startDrag($event, entry)" @dragend="endDrag">
              <button type="button" class="mb-files__open" @click="open(entry)">
                <v-icon :icon="entry.folder ? '$folder' : fileKind(entry.path).icon" size="18" class="mb-files__icon" />
                <span class="mb-files__name" :title="nameOf(entry.path)">{{ nameOf(entry.path) }}</span>
                <span v-if="!entry.folder" class="mb-files__meta">{{ formatSize(entry.size) }} · {{ when(entry.modified) }}</span>
              </button>
              <MercbotMenu location="bottom end">
                <template #activator="{ props: opener }">
                  <v-btn v-bind="opener" icon="$moreVert" size="x-small" variant="text" :loading="moving" :aria-label="`More for ${nameOf(entry.path)}`" />
                </template>
                <template #default="{ menu }">
                  <v-list v-bind="menu" density="compact">
                    <!-- readable-check: allow optional-call - optional operation: Download has only an href, which the link follows -->
                    <v-list-item v-for="item in menuFor(entry)" :key="item.title" role="menuitem" :title="item.title" :href="item.href" :download="item.href ? nameOf(entry.path) : undefined" @click="item.action?.()" />
                  </v-list>
                </template>
              </MercbotMenu>
            </li>
          </ul>
        </template>
        <template v-if="words">
          <p v-if="!searched && !wholeFolder && current" class="mb-files__empty" role="status">Looking in the whole folder…</p>
          <p v-else-if="searched?.listing?.partial" class="mb-files__empty">More than 5,000 match; the newest 300 of the first 5,000 found are shown.</p>
          <p v-else-if="searched?.listing?.left" class="mb-files__empty">The newest 300 that match are shown; {{ searched.listing.left }} older ones aren't.</p>
        </template>
        <template v-else>
          <p v-if="current?.partial" class="mb-files__empty">This folder has more than 5,000 files; the newest 300 of the first 5,000 found are shown.</p>
          <p v-else-if="current?.left" class="mb-files__empty">The newest 300 are shown; {{ current.left }} older ones aren't. Find searches them all.</p>
        </template>
      </section>
    </template>
    <!-- eslint-disable-next-line vue/no-restricted-syntax -- a file picker: the browser's own chooser, opened by Upload files -->
    <input ref="uploadInput" type="file" multiple hidden @change="uploadChosen">

    <MercbotDialogFrame :open="dialog.open" :title="dialog.mode === 'folder' ? 'New folder' : 'Rename'" @close="dialog.open = false">
      <v-text-field v-model="dialog.name" label="Name" variant="outlined" density="comfortable" autofocus :error-messages="dialog.error" @keydown.enter="saveDialog" />
      <template #actions>
        <MercbotPill @click="dialog.open = false">Cancel</MercbotPill>
        <MercbotPill v-pending="busy" tone="dark" @click="saveDialog">{{ dialogAction }}</MercbotPill>
      </template>
    </MercbotDialogFrame>
    <MercbotPlacePicker v-model="picker.open" :mode="picker.mode" :places="places" :more="searchable" @search="searchPlaces" :start="picker.from?.key || ''" :from="picker.from?.key || ''" :path="picker.path" @choose="picked" />
    <MercbotConfirmDialog v-model="asking" title="Let more people see it?" :text="question" :confirm-label="confirmLabel" :danger="false" @confirm="confirm" />
    <MercbotConfirmDialog
      v-model="deleteOpen"
      :title="`Delete ${deleting ? nameOf(deleting.path) : ''}?`"
      :text="deleting?.folder ? 'Only an empty folder can be deleted.' : 'It\'s gone for good, for everyone who can see this folder.'"
      @confirm="confirmDelete"
    />
    <Teleport to="body">
      <MercbotFileViewer v-if="viewing && place" :bot-id="place.botId" :chat-id="place.chat" :file="viewing" @close="viewing = null" />
    </Teleport>
  </div>
</template>

<style scoped src="./FileBrowser.css"></style>
