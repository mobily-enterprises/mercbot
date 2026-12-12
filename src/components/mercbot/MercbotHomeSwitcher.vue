<script setup>
import { nextTick, onMounted, ref, useId, watch } from "vue";
import { useRouter } from "vue-router";
import { currentHome } from "./homeApi.js";
import { homeChanges, homeInitial as initial, homeTileStyle as tileStyle, switcherRole, useHomes, useInvitations } from "./homesApi.js";
import MercbotHomeInvitations from "./MercbotHomeInvitations.vue";
import MercbotMenu from "./MercbotMenu.vue";
import MercbotNewHomeDialog from "./MercbotNewHomeDialog.vue";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";

// The home switcher (D-36), top left of the sidebar: which home you're in, the others you belong to, and Create a home,
// which opens New home (MercbotNewHomeDialog.vue: only the home's name, D-109). A home's tile is its initial in a colour
// picked from its name, so the same home always looks the same.
// In a copy with invitations on, the homes that invited the person head Your homes with Accept and Reject
// (MercbotHomeInvitations.vue), and until each is answered the switcher says so: a dot on its tile, expanded and as a
// rail, and a line naming the home ("Tonymobily's home invited you", "2 homes invited you") at the top of the menu and as
// the switcher's description. Never a popup: it waits until the person opens the menu. The invitations are read as the
// switcher starts, each time it opens and whenever the person's homes change.
// It is a menu (docs/ui-style.md, "Menus"), named by the switcher: the homes a group named Your homes of choices, the one
// the person is in checked, then Create a home; the invitations a group of Reject and Accept above them. The line saying
// who invited the person is hidden from a screen reader in the menu: the switcher's own description says it.
const paths = usePaths();
const props = defineProps({
  rail: { type: Boolean, default: false }
});

const router = useRouter();
const { homes, current, load } = useHomes();
const { invitations, line, answering, refusals, loadInvitations, answerInvitation } = useInvitations();
const open = ref(false);
const newHome = ref(false);
// The ids of the menu's own controls, which focus moves to as invitations are answered; the switcher's is the menu's.
const uid = useId();
const switcherMenu = ref(null);

onMounted(() => loadInvitations().catch(() => {}));
watch(homeChanges, () => loadInvitations().catch(() => {}));

function setOpen(value) {
  open.value = value;
  if (!value) return;
  load({ fresh: true }).catch(() => {});
  loadInvitations().catch(() => {});
}

function go(home) {
  open.value = false;
  if (home.slug !== currentHome()) router.push(paths.page("/", { params: { workspaceSlug: home.slug } }));
}

const focus = (id) => document.getElementById(id)?.focus();

/**
 * Accept or Reject pressed on an invitation. Accepted, the person goes to the home they joined, as choosing it in the
 * list does, and focus goes back to the switcher as the menu closes. Rejected, the menu stays open, focus going to the
 * next invitation's Accept, or to the first home once none is left. Refused, the server's words show under it.
 * @param {{ id: string, token: string, slug: string }} invitation
 * @param {"accept" | "refuse"} decision
 */
async function answer(invitation, decision) {
  const at = invitations.value.findIndex((entry) => entry.token === invitation.token);
  if (!(await answerInvitation(invitation, decision))) return;
  if (decision === "accept") {
    switcherMenu.value?.opener()?.focus();
    go(invitation);
    return;
  }
  await nextTick();
  const next = invitations.value[Math.min(at, invitations.value.length - 1)];
  focus(next ? `${uid}-invitation-${next.id}-accept` : `${uid}-home-0`);
}

function startNewHome() {
  open.value = false;
  newHome.value = true;
}
</script>

<template>
  <MercbotMenu
    ref="switcherMenu"
    :model-value="open"
    location="bottom start"
    :offset="6"
    :close-on-content-click="false"
    @update:model-value="setOpen"
  >
    <template #activator="{ props: menuProps }">
      <button
        v-bind="menuProps"
        type="button"
        class="mb-home"
        :class="{ 'mb-home--rail': props.rail }"
        :aria-label="current ? `Home: ${current.name}. Switch home` : 'Switch home'"
        :aria-describedby="line ? `${uid}-invited` : undefined"
      >
        <span class="mb-home__tile" :style="tileStyle(current)">
          {{ current ? initial(current) : "" }}
          <span v-if="line" class="mb-home__invited-dot" aria-hidden="true" />
        </span>
        <template v-if="!props.rail">
          <span class="mb-home__name">{{ current?.name || "" }}</span>
          <v-icon icon="$expand" size="14" class="mb-home__chevron" />
        </template>
        <span v-if="line" :id="`${uid}-invited`" class="mb-home__invited-words">{{ line }}</span>
      </button>
    </template>

    <template #default="{ menu }">
      <div v-bind="menu" class="mb-home-menu">
        <p v-if="line" class="mb-home-menu__invited" aria-hidden="true">
          <v-icon icon="$mail" size="16" />
          <span>{{ line }}</span>
        </p>
        <p :id="`${uid}-homes`" class="mb-home-menu__label" aria-hidden="true">Your homes</p>
        <MercbotHomeInvitations
          v-if="invitations.length"
          :invitations="invitations"
          :answering="answering"
          :refusals="refusals"
          :id-prefix="uid"
          @answer="answer"
        />
        <v-list density="compact" class="py-0" role="group" :aria-labelledby="`${uid}-homes`">
          <v-list-item
            v-for="(home, index) in homes || []"
            :id="`${uid}-home-${index}`"
            :key="home.id"
            min-height="40"
            class="mb-home-menu__item px-3"
            role="menuitemradio"
            :aria-checked="String(home.slug === currentHome())"
            @click="go(home)"
          >
            <template #prepend>
              <span class="mb-home__tile mb-home__tile--small" :style="tileStyle(home)">{{ initial(home) }}</span>
            </template>
            <span class="mb-home-menu__text">
              <span class="mb-home-menu__name">{{ home.name }}</span>
              <span v-if="switcherRole(home, homes)" class="mb-home-menu__role">{{ switcherRole(home, homes) }}</span>
            </span>
            <template #append>
              <v-icon v-if="home.slug === currentHome()" icon="$check" size="16" />
            </template>
          </v-list-item>
        </v-list>
        <v-divider class="my-1" />
        <v-list density="compact" class="py-0" role="none">
          <v-list-item min-height="36" class="mb-home-menu__item px-3" role="menuitem" @click="startNewHome">
            <template #prepend><v-icon icon="$add" size="16" /></template>
            <span class="mb-home-menu__text">Create a home</span>
          </v-list-item>
        </v-list>
      </div>
    </template>
  </MercbotMenu>
  <MercbotNewHomeDialog v-model:open="newHome" />
</template>

<style scoped>
.mb-home {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  height: 30px;
  padding: 0 4px 0 2px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgb(var(--v-theme-on-surface));
  font: inherit;
  cursor: pointer;
}

.mb-home:hover,
.mb-home[aria-expanded="true"] {
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-home:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-home--rail {
  padding: 0;
  width: 32px;
  justify-content: center;
}

.mb-home__tile {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 8px;
  font-size: 11px;
  font-weight: 600;
}

/* A pending invitation's dot on the switcher's tile, as the phone's drawer button has for news. */
.mb-home__invited-dot {
  position: absolute;
  top: -4px;
  right: -4px;
  width: 10px;
  height: 10px;
  border: 2px solid rgb(var(--v-theme-surface-container-low));
  border-radius: 50%;
  background: rgb(var(--v-theme-link));
  pointer-events: none;
}

/* The switcher's description, read by a screen reader and not drawn: the menu shows the same words. */
.mb-home__invited-words {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.mb-home__tile--small {
  width: 24px;
  height: 24px;
  font-size: 12px;
}

.mb-home__name {
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-home__chevron {
  flex: none;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-home-menu {
  width: 260px;
  padding: 6px 0;
  background: rgb(var(--v-theme-surface));
}

.mb-home-menu__invited {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 2px 12px 8px;
  font-size: 13px;
  font-weight: 600;
}

.mb-home-menu__invited span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-home-menu__label {
  margin: 2px 12px 4px;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-home-menu__item :deep(.v-list-item__prepend) {
  margin-right: 10px;
}

.mb-home-menu__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  font-size: 14px;
}

.mb-home-menu__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-home-menu__role {
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
