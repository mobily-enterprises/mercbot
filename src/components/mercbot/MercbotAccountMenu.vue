<script setup>
import { computed, reactive, ref } from "vue";
import { accountApi, spentWords } from "./accountApi.js";
import extensions from "./extensions.js";
import { monthLabel } from "./spendingView.js";
import MercbotSpendingBox from "./MercbotSpendingBox.vue";
import { usePhone } from "./usePhone.js";
import MercbotInlineSubmenu from "./MercbotInlineSubmenu.vue";
import MercbotMenu from "./MercbotMenu.vue";
import { useAppInstall } from "./appInstall.js";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { replayAppsTour } from "./tour/appsTourApi.js";
import { shellPreferences } from "./shellPreferences.js";

// Account button plus its menu (D-16). The first row shows this month's spending (D-73), with a box leading to
// Settings → Spending: beside the row under the pointer on a computer, under it in the menu on a phone, which has no
// pointer to hover with (the menu then as wide as the phone allows, its items 48px tall); Help and support's items,
// beside it on a computer, open under their row on a phone, at a tap (MercbotInlineSubmenu.vue). Help opens a new tab;
// the support submenu also opens the shortcuts sheet and the about dialog (the shell shows them). Your account, above
// Settings, asks the sidebar to open the person's own account page (/account), on the web and in the phone apps alike;
// Settings is the home's. A copy built on Mercbot adds its own items (extensions.js), such as another account and
// signing out: a person's own copy has neither (D-81). It is a menu (docs/ui-style.md, "Menus") named by the account
// button, each row a menu item; on a computer a click on Spending's row opens Settings → Spending, as its box's See
// spending does; on a phone Spending's row, which only says the month's figure, can't be chosen.
// The seam's old name stops the menu, so a copy still naming it renames it rather than losing its section unseen.
if (Object.hasOwn(extensions, "creditSection")) {
  throw new Error("extensions.js names creditSection, which is now spendingActionSection: rename it there");
}
const paths = usePaths();
const props = defineProps({
  displayName: { type: String, required: true },
  initials: { type: String, required: true },
  // The person's own picture, shown in place of their initials when they have one.
  picture: { type: String, default: "" },
  expandable: { type: Boolean, default: true },
  // In the sidebar footer the button is the initials alone, open or closed, so Skills and Connect apps keep their places.
  collapsed: { type: Boolean, default: false },
  rail: { type: Boolean, default: false }
});
const emit = defineEmits(["shortcuts", "about", "account", "settings", "usage"]);
// The items a copy built on Mercbot adds, by where they go. One not for everyone is asked whether the person sees it
// once, the first time the menu opens; one whose answer failed is asked again the next time.
const shown = ref(new Set());
const asked = new Set();
function askVisible() {
  for (const item of extensions.accountMenu) {
    if (!item.visible || asked.has(item.title)) continue;
    asked.add(item.title);
    item.visible().then(
      (yes) => {
        if (yes) shown.value = new Set([...shown.value, item.title]);
      },
      () => asked.delete(item.title)
    );
  }
}
const added = (place) => extensions.accountMenu.filter((item) => item.place === place && (!item.visible || shown.value.has(item.title)));

const menuOpen = ref(false);
const usage = ref(null);
// The month's spending couldn't be read: the row says so, and opening the menu again asks again.
const usageFailed = ref(false);
const named = computed(() => props.expandable && !props.collapsed);
// A picture that doesn't load (its storage is unavailable, say) gives way to the initials until the picture changes.
const brokenPicture = ref("");
const showsPicture = computed(() => Boolean(props.picture) && brokenPicture.value !== props.picture);
const pictureFailed = () => { brokenPicture.value = props.picture; };

function setMenuOpen(value) {
  menuOpen.value = value;
  if (!value) return;
  askVisible();
  usageFailed.value = false;
  accountApi.usage().then((result) => { usage.value = result; }).catch(() => { usageFailed.value = true; });
}

// The row shows this month's spending (D-73), the whole home's for its owners and admins and a member's own. Its
// submenu says whose it is, or what a copy built on Mercbot adds under it (the summary's `note`, shown as needing
// attention when `attention` says so), and leads to Settings: to Spending by "See spending", and by the summary's
// `action`, when a copy names one, to the section the copy names for it (extensions.js spendingActionSection, Spending
// unless it names another; a copy still naming the seam's old name, creditSection, stops here, naming the new one).
const useText = () => (usage.value ? spentWords(usage.value.monthNano, usage.value.unknownCalls) : "");
function noteText() {
  if (!usage.value) return usageFailed.value ? "Spending couldn't be read just now. Open this menu again to retry." : "Checking your spending…";
  if (usage.value.note) return usage.value.note;
  return usage.value.scope === "home" ? "Everyone in this home" : "Your bots' work for you";
}
// The box's words (MercbotSpendingBox.vue), the same on a computer and on a phone.
const spending = computed(() => ({
  figure: useText(),
  month: usage.value ? monthLabel(usage.value.month, { year: false }) : "This month",
  note: noteText(),
  attention: Boolean(usage.value?.note && usage.value.attention),
  items: [...(usage.value?.action ? [usage.value.action] : []), "See spending"]
}));
const phone = usePhone();
const rowHeight = computed(() => (phone.value ? 48 : 32));
// Spending's box and Help and support open in menus beside their rows on a computer, as the pointer or the keyboard
// reaches the row (Vuetify's open on hover, and on focus); the row takes no click, as before, and the arrows reach it
// (tabindex -1). The right arrow, Enter or Space on it open its menu, if it isn't yet, and go onto its first item; Escape
// or Tab there come back to the row (MercbotMenu). Vuetify's own `submenu` would give the arrows too, but would keep
// the menu open after the pointer has left its row. Neither takes the focus as it opens (Vuetify's capture-focus): open,
// it pulled the focus into itself when the down arrow moved on to the next row, and closing gave it back to its own.
const beside = reactive({ spending: false, help: false });
const besideRow = ({ onClick: _click, ...row }) => ({ ...row, tabindex: -1 });
const INTO_BESIDE = new Set(["ArrowRight", "Enter", " "]);
function enterBeside(which, event) {
  if (phone.value || !INTO_BESIDE.has(event.key)) return;
  event.preventDefault();
  beside[which] = true;
  const row = event.currentTarget;
  // The menu shows a frame or more after it opens, and its items can't take the focus before.
  const into = (frames) => {
    const first = document.querySelector(`[aria-labelledby="${row.id}"] [role="menuitem"]`);
    first?.focus();
    if (document.activeElement !== first && frames > 1) requestAnimationFrame(() => into(frames - 1));
  };
  into(10);
}
// What holds Help and support's items: a menu beside its row under the pointer, or, on a phone, a group under it at a tap.
const helpMenu = computed(() => (phone.value ? MercbotInlineSubmenu : MercbotMenu));
const helpBeside = computed(() => (phone.value ? {} : {
  openOnHover: true,
  location: "end top",
  offset: 4,
  captureFocus: false,
  modelValue: beside.help,
  "onUpdate:modelValue": (open) => { beside.help = open; }
}));
function leave(path) {
  menuOpen.value = false;
  window.open(path, "_blank", "noopener");
}

function support(event) {
  menuOpen.value = false;
  emit(event);
}

// An item of the Spending box: See spending opens Spending; the copy's action, the section the copy names for it.
function seeSpending(item) {
  menuOpen.value = false;
  if (item === "See spending") emit("usage");
  else emit("settings", extensions.spendingActionSection);
}

// The apps tour again (D-278), run by the shell's tour: a replay tells the server nothing.
function takeAppsTour() {
  menuOpen.value = false;
  replayAppsTour();
}

// Your account: the person's own account page, the account surface's root, which the sidebar opens.
function openAccount() {
  menuOpen.value = false;
  emit("account", paths.page("/", { surface: "account" }));
}

// Install app (D-133): the browser's own sheet where it has one, else the guide for this device; gone once installed.
const { canInstall, install } = useAppInstall();
// Amazing mode, from Classic (D-322): the way back to one big Mercbot above the chat, kept on this device as the setup's
// choice is.
function amazingMode() {
  menuOpen.value = false;
  shellPreferences.mode = "amazing";
}

function installApp() {
  menuOpen.value = false;
  install().catch(() => {});
}

function choose(item) {
  menuOpen.value = false;
  item.run();
}
</script>

<template>
  <MercbotMenu
    :model-value="menuOpen"
    location="top start"
    origin="bottom start"
    :offset="6"
    @update:model-value="setMenuOpen"
  >
    <template #activator="{ props: menuProps }">
      <button
        v-bind="menuProps"
        type="button"
        class="mb-account"
        :class="{ 'mb-account--rail': rail, 'mb-account--expanded': named }"
        :aria-label="displayName"
      >
        <img v-if="showsPicture" class="mb-account__picture" :src="picture" alt="" @error="pictureFailed">
        <span v-else class="mb-account__initials">{{ initials }}</span>
        <span v-if="named" class="mb-account__name">{{ displayName }}</span>
      </button>
    </template>

    <template #default="{ menu }">
      <v-list
        v-bind="menu"
        density="compact"
        class="mb-account-menu py-1"
        :class="{ 'mb-account-menu--phone': phone }"
        :width="phone ? 'calc(100vw - 32px)' : 228"
        :prepend-gap="8"
      >
        <template v-if="phone">
          <v-list-item :min-height="rowHeight" class="mb-account-menu__item px-3" role="menuitem" aria-disabled="true" tabindex="-1">
            <template #prepend><v-icon icon="$speed" size="14" /></template>
            <span class="mb-account-menu__text">Spending</span>
            <template #append><span class="mb-account-menu__note">{{ spending.figure }}</span></template>
          </v-list-item>
          <MercbotSpendingBox :spending="spending" phone @see="seeSpending" />
        </template>
        <MercbotMenu v-else v-model="beside.spending" open-on-hover location="end top" :offset="4" :capture-focus="false">
          <template #activator="{ props: spendingProps }">
            <v-list-item v-bind="besideRow(spendingProps)" :min-height="rowHeight" class="mb-account-menu__item px-3" role="menuitem" @click="seeSpending('See spending')" @keydown="enterBeside('spending', $event)">
              <template #prepend><v-icon icon="$speed" size="14" /></template>
              <span class="mb-account-menu__text">Spending</span>
              <template #append>
                <span class="mb-account-menu__note">{{ spending.figure }}</span>
                <v-icon icon="$chevronRight" size="14" />
              </template>
            </v-list-item>
          </template>
          <template #default="{ menu: menuBeside }">
            <MercbotSpendingBox v-bind="menuBeside" :spending="spending" @see="seeSpending" />
          </template>
        </MercbotMenu>
        <v-list-item v-for="item in added('menu')" :key="item.title" :min-height="rowHeight" class="mb-account-menu__item px-3" role="menuitem" @click="choose(item)">
          <template #prepend><v-icon :icon="item.icon" size="14" /></template>
          <span class="mb-account-menu__text">{{ item.title }}</span>
        </v-list-item>
        <component :is="helpMenu" v-bind="helpBeside">
          <template #activator="{ props: supportProps, isActive: helpShown }">
            <v-list-item
              v-bind="phone ? supportProps : besideRow(supportProps)"
              :min-height="rowHeight"
              class="mb-account-menu__item px-3"
              role="menuitem"
              @keydown="enterBeside('help', $event)"
            >
              <template #prepend><v-icon icon="$support" size="14" /></template>
              <span class="mb-account-menu__text">Help and support</span>
              <template #append><v-icon :icon="!phone ? '$chevronRight' : helpShown ? '$collapse' : '$expand'" size="14" /></template>
            </v-list-item>
          </template>
          <template #default="{ menu: menuBeside }">
            <v-list v-bind="phone ? { role: 'none' } : menuBeside" density="compact" class="mb-account-menu py-1" :width="phone ? undefined : 178" :prepend-gap="8">
              <v-list-item min-height="32" class="px-3" role="menuitem" @click="leave(paths.page('/', { surface: 'help' }))">
                <template #prepend><v-icon icon="$menuBookFilled" size="14" /></template>
                <span class="mb-account-menu__text">Help centre</span>
              </v-list-item>
              <v-list-item min-height="32" class="px-3" role="menuitem" @click="takeAppsTour">
                <template #prepend><v-icon icon="$gridView" size="14" /></template>
                <span class="mb-account-menu__text">Take the apps tour</span>
              </v-list-item>
              <v-list-item min-height="32" class="px-3" role="menuitem" @click="support('shortcuts')">
                <template #prepend><v-icon icon="$keyboard" size="14" /></template>
                <span class="mb-account-menu__text">Keyboard shortcuts</span>
              </v-list-item>
              <v-list-item min-height="32" class="px-3" role="menuitem" @click="support('about')">
                <template #prepend><v-icon icon="$info" size="14" /></template>
                <span class="mb-account-menu__text">About Mercbot</span>
              </v-list-item>
              <v-list-item v-for="item in added('support')" :key="item.title" min-height="32" class="px-3" role="menuitem" @click="choose(item)">
                <template #prepend><v-icon :icon="item.icon" size="14" /></template>
                <span class="mb-account-menu__text">{{ item.title }}</span>
              </v-list-item>
            </v-list>
          </template>
        </component>
        <v-list-item v-if="canInstall" :min-height="rowHeight" class="mb-account-menu__item px-3" role="menuitem" @click="installApp">
          <template #prepend><v-icon icon="$mobile" size="14" /></template>
          <span class="mb-account-menu__text">Install app</span>
        </v-list-item>
        <v-list-item :min-height="rowHeight" class="mb-account-menu__item px-3" role="menuitem" @click="openAccount">
          <template #prepend><v-icon icon="$accountCircle" size="14" /></template>
          <span class="mb-account-menu__text">Your account</span>
        </v-list-item>
        <v-list-item :min-height="rowHeight" class="mb-account-menu__item px-3" role="menuitem" @click="support('settings')">
          <template #prepend><v-icon icon="$settings" size="14" /></template>
          <span class="mb-account-menu__text">Settings</span>
        </v-list-item>
        <v-list-item :min-height="rowHeight" class="mb-account-menu__item px-3" role="menuitem" @click="amazingMode">
          <template #prepend><v-icon icon="$smartToy" size="14" /></template>
          <span class="mb-account-menu__text">Amazing! mode</span>
        </v-list-item>
        <template v-if="added('foot').length">
          <v-divider class="my-1" />
          <v-list-item v-for="item in added('foot')" :key="item.title" :min-height="rowHeight" class="mb-account-menu__item px-3" role="menuitem" @click="choose(item)">
            <template #prepend><v-icon :icon="item.icon" size="14" /></template>
            <span class="mb-account-menu__text">{{ item.title }}</span>
          </v-list-item>
        </template>
      </v-list>
    </template>
  </MercbotMenu>
</template>

<style scoped>
.mb-account {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 8px;
  height: 36px;
  min-width: 36px;
  padding: 0;
  font: inherit;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 18px;
  background: rgb(var(--v-theme-surface-container-highest));
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
}

.mb-account:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-account--expanded {
  width: 170px;
}

.mb-account--rail {
  background: rgb(var(--v-theme-surface));
  border-color: rgb(var(--v-theme-outline-variant));
}

.mb-account__initials {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 34px;
  font-size: 14px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-account__picture {
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  object-fit: cover;
}

.mb-account__name {
  overflow: hidden;
  padding-right: 14px;
  font-size: 15px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-account-menu__text {
  font-size: 13px;
  white-space: nowrap;
}

.mb-account-menu__note {
  margin-right: 4px;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

/* On a phone the menu's words are a size larger, for reading at arm's length. */
.mb-account-menu--phone .mb-account-menu__text {
  font-size: 14px;
}

.mb-account-menu--phone .mb-account-menu__note {
  font-size: 14px;
}
</style>
