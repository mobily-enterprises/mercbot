<script setup>
import { BRAND_ORANGE } from "@/theme/palettes.js";
import { SPECIAL_SHAPE } from "./avatarShapes.js";
import MercbotAvatar from "./MercbotAvatar.vue";

// The drawing on each of amazing mode's menu tiles (D-322; the owner, 21 Dec 2026: "it needs to have GRAPHICS for each
// item"): a small picture of what the tile does, drawn in code in the theme's colours, on a tinted square of its own.
// Still drawings, nothing moves: the menu costs nothing while it's open.
defineProps({
  // "rooms", "room", "connect", "setup", "settings", "classic", "own", "invite", "leave" or "thisroom"; a drawn thing's action
  // or the menu's own (amazingMenu.js: "files", "watch", "tasks", "pinned", "mute", "unmute", "invitations", "find",
  // "search"); the pocket's ("dark", "notifications", "people", "you", "help", "install", "homefiles", "extra",
  // "signout"); or a Settings section's
  // "set-…" (settingsCards.js).
  kind: { type: String, required: true }
});
const MERCBOT = Object.freeze({ id: "menu-mercbot", name: "Mercbot", color: BRAND_ORANGE, shape: SPECIAL_SHAPE.id });
</script>

<template>
  <span class="mb-menu-art" :class="`mb-menu-art--${kind}`" aria-hidden="true">
    <MercbotAvatar v-if="kind === 'own'" :bot="MERCBOT" :size="44" state="happy" still />
    <svg v-else viewBox="0 0 64 64" width="52" height="52">
      <!-- Go to a room: a door ajar, light coming through. -->
      <template v-if="kind === 'rooms' || kind === 'room'">
        <rect x="16" y="10" width="32" height="46" rx="4" class="mb-menu-art__frame" />
        <path d="M20 14 L38 18 L38 56 L20 52 Z" class="mb-menu-art__main" />
        <circle cx="33" cy="36" r="2" class="mb-menu-art__ink" />
        <path d="M8 56 H56" class="mb-menu-art__line" />
        <g v-if="kind === 'room'">
          <circle cx="48" cy="16" r="10" class="mb-menu-art__accent" />
          <path d="M48 11 V21 M43 16 H53" class="mb-menu-art__on-accent" />
        </g>
      </template>
      <!-- Connect an account: a plug meeting its socket, a spark between. -->
      <template v-else-if="kind === 'connect'">
        <rect x="6" y="24" width="22" height="16" rx="5" class="mb-menu-art__main" />
        <path d="M28 28 H34 M28 36 H34" class="mb-menu-art__line" />
        <rect x="38" y="22" width="20" height="20" rx="6" class="mb-menu-art__frame" />
        <circle cx="44" cy="32" r="2" class="mb-menu-art__ink" /><circle cx="52" cy="32" r="2" class="mb-menu-art__ink" />
        <path d="M33 12 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z" class="mb-menu-art__accent" />
      </template>
      <!-- Settings: a cog. -->
      <template v-else-if="kind === 'settings'">
        <g class="mb-menu-art__main">
          <rect v-for="tooth in 8" :key="tooth" x="28" y="8" width="8" height="12" rx="2" :transform="`rotate(${tooth * 45} 32 32)`" />
          <circle cx="32" cy="32" r="16" />
        </g>
        <circle cx="32" cy="32" r="6" class="mb-menu-art__frame" />
      </template>
      <!-- Classic: a window with its sidebar and lines. -->
      <template v-else-if="kind === 'classic'">
        <rect x="8" y="12" width="48" height="40" rx="5" class="mb-menu-art__frame" />
        <rect x="8" y="12" width="15" height="40" rx="5" class="mb-menu-art__main" />
        <path d="M28 22 H48 M28 30 H44 M28 38 H48" class="mb-menu-art__line" />
      </template>
      <!-- Invite someone: two faces, a plus. -->
      <template v-else-if="kind === 'invite'">
        <circle cx="24" cy="26" r="9" class="mb-menu-art__main" />
        <path d="M10 52 a14 14 0 0 1 28 0 z" class="mb-menu-art__main" />
        <circle cx="44" cy="22" r="7" class="mb-menu-art__frame" />
        <path d="M33 46 a11 11 0 0 1 22 0 z" class="mb-menu-art__frame" />
        <circle cx="49" cy="46" r="9" class="mb-menu-art__accent" />
        <path d="M49 42 V50 M45 46 H53" class="mb-menu-art__on-accent" />
      </template>
      <!-- Leave this room: a door, an arrow out. -->
      <template v-else-if="kind === 'leave'">
        <rect x="10" y="10" width="28" height="46" rx="4" class="mb-menu-art__frame" />
        <circle cx="31" cy="34" r="2" class="mb-menu-art__ink" />
        <path d="M30 32 H54 M46 24 L54 32 L46 40" class="mb-menu-art__arrow" />
      </template>
      <!-- This room: the room's name sign, hung from two cords, its name in lines and a star. -->
      <template v-else-if="kind === 'thisroom'">
        <path d="M24 8 L18 22 M40 8 L46 22" class="mb-menu-art__line" />
        <circle cx="32" cy="8" r="3" class="mb-menu-art__ink" />
        <rect x="8" y="22" width="48" height="28" rx="6" class="mb-menu-art__main" />
        <path d="M16 32 H40 M16 41 H32" class="mb-menu-art__on-main" />
        <path d="M47 33 l2 4 4 1 -3 3 1 4 -4 -2 -4 2 1 -4 -3 -3 4 -1z" class="mb-menu-art__accent" />
      </template>
      <!-- Mute and Unmute: the room's lamp, dark with its pull-cord down, or lit and glowing. -->
      <template v-else-if="kind === 'mute' || kind === 'unmute'">
        <path d="M32 6 V14" class="mb-menu-art__line" />
        <path d="M18 34 L46 34 L40 14 L24 14 Z" class="mb-menu-art__main" />
        <path d="M32 34 V54 M22 56 H42" class="mb-menu-art__line" />
        <path v-if="kind === 'mute'" d="M42 34 V44" class="mb-menu-art__line" />
        <g v-else>
          <circle cx="32" cy="38" r="5" class="mb-menu-art__accent" />
          <path d="M12 42 L8 46 M52 42 L56 46 M32 44 V48" class="mb-menu-art__line" />
        </g>
      </template>
      <!-- Invitations: an envelope, sealed, a heart on its flap. -->
      <template v-else-if="kind === 'invitations'">
        <rect x="8" y="16" width="48" height="34" rx="5" class="mb-menu-art__main" />
        <path d="M10 18 L32 36 L54 18" class="mb-menu-art__on-main" />
        <path d="M32 30 c-3 -4 -9 -2 -7 3 l7 6 7 -6 c2 -5 -4 -7 -7 -3z" class="mb-menu-art__accent" />
      </template>
      <!-- Find in this chat: a speech bubble, a magnifier over its lines. -->
      <template v-else-if="kind === 'find'">
        <path d="M8 12 H48 a4 4 0 0 1 4 4 V36 a4 4 0 0 1 -4 4 H22 L12 48 V40 H8 a4 4 0 0 1 -4 -4 V16 a4 4 0 0 1 4 -4z" class="mb-menu-art__main" />
        <path d="M12 22 H34 M12 30 H26" class="mb-menu-art__on-main" />
        <circle cx="44" cy="40" r="9" class="mb-menu-art__frame" />
        <path d="M44 40 m-6 0 a6 6 0 1 0 12 0 a6 6 0 1 0 -12 0 M51 47 L58 54" class="mb-menu-art__arrow" />
      </template>
      <!-- Find anything: a big magnifier, a sparkle in its glass. -->
      <template v-else-if="kind === 'search'">
        <circle cx="28" cy="28" r="16" class="mb-menu-art__frame" />
        <path d="M28 28 m-14 0 a14 14 0 1 0 28 0 a14 14 0 1 0 -28 0 M39 39 L54 54" class="mb-menu-art__arrow" />
        <path d="M28 19 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z" class="mb-menu-art__accent" />
      </template>
      <!-- Files: the room's filing cabinet, three drawers, the top one pulled out a little with a paper in it. -->
      <template v-else-if="kind === 'files'">
        <rect x="14" y="8" width="36" height="50" rx="4" class="mb-menu-art__main" />
        <rect x="12" y="10" width="40" height="14" rx="3" class="mb-menu-art__frame" />
        <path d="M24 10 L26 4 L40 4 L38 10" class="mb-menu-art__frame" />
        <path d="M18 34 H46 M18 48 H46 M28 17 H36 M28 41 H36 M28 54 H36" class="mb-menu-art__on-main" />
      </template>
      <!-- Computer: a TV, its screen lit, a remote beside it. -->
      <template v-else-if="kind === 'watch'">
        <rect x="6" y="10" width="44" height="32" rx="4" class="mb-menu-art__main" />
        <rect x="11" y="15" width="34" height="22" rx="2" class="mb-menu-art__frame" />
        <path d="M16 22 H28 M16 29 H24 M22 42 L18 50 M34 42 L38 50" class="mb-menu-art__line" />
        <rect x="44" y="40" width="12" height="20" rx="5" class="mb-menu-art__accent" />
        <circle cx="50" cy="46" r="2" class="mb-menu-art__frame" />
      </template>
      <!-- Recurring tasks: the room's clock, its hands at ten past ten, an arrow going round. -->
      <template v-else-if="kind === 'tasks'">
        <circle cx="32" cy="32" r="22" class="mb-menu-art__main" />
        <circle cx="32" cy="32" r="17" class="mb-menu-art__frame" />
        <path d="M32 32 V20 M32 32 L41 29" class="mb-menu-art__arrow" />
        <path d="M50 10 l4 8 -9 0z" class="mb-menu-art__accent" />
      </template>
      <!-- Notice board: a cork board, notes pinned on it. -->
      <template v-else-if="kind === 'pinned'">
        <rect x="6" y="10" width="52" height="42" rx="4" class="mb-menu-art__main" />
        <rect x="12" y="16" width="16" height="14" rx="1" class="mb-menu-art__frame" />
        <rect x="34" y="18" width="18" height="12" rx="1" class="mb-menu-art__frame" />
        <rect x="20" y="34" width="20" height="12" rx="1" class="mb-menu-art__frame" />
        <circle cx="20" cy="17" r="2.5" class="mb-menu-art__accent" />
        <circle cx="43" cy="19" r="2.5" class="mb-menu-art__accent" />
        <circle cx="30" cy="35" r="2.5" class="mb-menu-art__accent" />
      </template>
      <!-- The pocket's (plan item 16). Dark mode: a moon and a star. -->
      <template v-else-if="kind === 'dark'">
        <path d="M40 10 a22 22 0 1 0 14 34 a18 18 0 0 1 -14 -34z" class="mb-menu-art__main" />
        <path d="M18 14 l2 4 4 2 -4 2 -2 4 -2 -4 -4 -2 4 -2z" class="mb-menu-art__accent" />
      </template>
      <!-- Notifications: a bell ringing. -->
      <template v-else-if="kind === 'notifications'">
        <path d="M32 10 a14 14 0 0 1 14 14 V38 L52 46 H12 L18 38 V24 a14 14 0 0 1 14 -14z" class="mb-menu-art__main" />
        <circle cx="32" cy="52" r="5" class="mb-menu-art__accent" />
        <path d="M8 18 L4 14 M56 18 L60 14" class="mb-menu-art__line" />
      </template>
      <!-- People: three figures, the middle one in front. -->
      <template v-else-if="kind === 'people'">
        <circle cx="16" cy="24" r="7" class="mb-menu-art__frame" /><circle cx="48" cy="24" r="7" class="mb-menu-art__frame" />
        <path d="M4 50 a12 12 0 0 1 24 0z M36 50 a12 12 0 0 1 24 0z" class="mb-menu-art__frame" />
        <circle cx="32" cy="22" r="9" class="mb-menu-art__main" />
        <path d="M16 56 a16 16 0 0 1 32 0z" class="mb-menu-art__main" />
      </template>
      <!-- You: one figure in a round frame, a star by it. -->
      <template v-else-if="kind === 'you'">
        <circle cx="32" cy="32" r="24" class="mb-menu-art__frame" />
        <circle cx="32" cy="26" r="9" class="mb-menu-art__main" />
        <path d="M16 50 a16 14 0 0 1 32 0z" class="mb-menu-art__main" />
        <path d="M50 8 l2 4 4 1 -3 3 1 4 -4 -2 -4 2 1 -4 -3 -3 4 -1z" class="mb-menu-art__accent" />
      </template>
      <!-- Help: a life ring. -->
      <template v-else-if="kind === 'help'">
        <circle cx="32" cy="32" r="22" class="mb-menu-art__main" />
        <circle cx="32" cy="32" r="10" class="mb-menu-art__frame" />
        <path d="M17 17 L25 25 M47 17 L39 25 M17 47 L25 39 M47 47 L39 39" class="mb-menu-art__on-main" />
      </template>
      <!-- Install on phone: a phone, an arrow coming down into it. -->
      <template v-else-if="kind === 'install'">
        <rect x="18" y="6" width="28" height="52" rx="6" class="mb-menu-art__main" />
        <rect x="22" y="12" width="20" height="36" rx="2" class="mb-menu-art__frame" />
        <path d="M32 16 V40 M24 32 L32 40 L40 32" class="mb-menu-art__arrow" />
      </template>
      <!-- Home files: a folder, a little house on it. -->
      <template v-else-if="kind === 'homefiles'">
        <path d="M6 16 H24 L30 22 H58 V52 H6z" class="mb-menu-art__main" />
        <path d="M22 44 V34 L32 26 L42 34 V44z" class="mb-menu-art__frame" />
        <rect x="29" y="36" width="6" height="8" class="mb-menu-art__accent" />
      </template>
      <!-- Add apps and bots: three app tiles and a bot's face in a grid, a plus on it. -->
      <template v-else-if="kind === 'setup'">
        <rect x="8" y="8" width="20" height="20" rx="5" class="mb-menu-art__main" />
        <rect x="32" y="8" width="20" height="20" rx="5" class="mb-menu-art__main" />
        <rect x="8" y="32" width="20" height="20" rx="5" class="mb-menu-art__main" />
        <circle cx="42" cy="42" r="11" class="mb-menu-art__frame" />
        <circle cx="38" cy="40" r="2" class="mb-menu-art__ink" /><circle cx="46" cy="40" r="2" class="mb-menu-art__ink" />
        <circle cx="52" cy="52" r="9" class="mb-menu-art__accent" />
        <path d="M52 48 V56 M48 52 H56" class="mb-menu-art__on-accent" />
      </template>
      <!-- What a copy adds, and anything else of the pocket's: a pocket with a star. -->
      <template v-else-if="kind === 'extra'">
        <path d="M10 14 H54 V34 a22 22 0 0 1 -44 0z" class="mb-menu-art__main" />
        <path d="M14 22 H50" class="mb-menu-art__on-main" />
        <path d="M32 30 l3 6 6 1 -4 4 1 6 -6 -3 -6 3 1 -6 -4 -4 6 -1z" class="mb-menu-art__accent" />
      </template>
      <!-- Sign out: a door, an arrow leaving it. -->
      <template v-else-if="kind === 'signout'">
        <rect x="8" y="10" width="26" height="46" rx="4" class="mb-menu-art__main" />
        <circle cx="27" cy="34" r="2" class="mb-menu-art__frame" />
        <path d="M30 32 H56 M48 24 L56 32 L48 40" class="mb-menu-art__arrow" />
      </template>
      <!-- Settings' sections (the Settings card's tiles, settingsCards.js), one drawing each. -->
      <!-- General: three sliders, each at its own setting. -->
      <template v-else-if="kind === 'set-general'">
        <path d="M12 18 H52 M12 32 H52 M12 46 H52" class="mb-menu-art__line" />
        <circle cx="24" cy="18" r="6" class="mb-menu-art__frame" /><circle cx="42" cy="32" r="6" class="mb-menu-art__frame" />
        <circle cx="30" cy="46" r="6" class="mb-menu-art__accent" />
      </template>
      <!-- Computer: a screen on its stand, a prompt on it. -->
      <template v-else-if="kind === 'set-computer'">
        <rect x="8" y="12" width="48" height="32" rx="5" class="mb-menu-art__main" />
        <path d="M16 22 L22 27 L16 32 M26 34 H36" class="mb-menu-art__on-main" />
        <path d="M32 44 V52 M22 54 H42" class="mb-menu-art__line" />
      </template>
      <!-- Permissions: a shield with a tick. -->
      <template v-else-if="kind === 'set-permissions'">
        <path d="M32 6 L52 14 V30 C52 44 43 53 32 58 C21 53 12 44 12 30 V14 Z" class="mb-menu-art__main" />
        <path d="M22 32 L29 39 L43 24" class="mb-menu-art__on-main" />
      </template>
      <!-- File storage: a folder, a page peeking out. -->
      <template v-else-if="kind === 'set-files'">
        <rect x="18" y="12" width="28" height="30" rx="3" class="mb-menu-art__frame" />
        <path d="M8 20 H26 L31 26 H56 V52 H8 Z" class="mb-menu-art__main" />
        <path d="M24 12 H40" class="mb-menu-art__line" />
      </template>
      <!-- Website: a globe, its meridians and latitudes. -->
      <template v-else-if="kind === 'set-website'">
        <circle cx="32" cy="32" r="22" class="mb-menu-art__main" />
        <path d="M10 32 H54 M32 10 C22 22 22 42 32 54 M32 10 C42 22 42 42 32 54" class="mb-menu-art__on-main" />
      </template>
      <!-- Templates: three pages fanned, the top one written on. -->
      <template v-else-if="kind === 'set-templates'">
        <rect x="10" y="16" width="30" height="38" rx="4" class="mb-menu-art__frame" transform="rotate(-10 25 35)" />
        <rect x="22" y="10" width="30" height="40" rx="4" class="mb-menu-art__main" />
        <path d="M28 20 H46 M28 28 H46 M28 36 H40" class="mb-menu-art__on-main" />
      </template>
      <!-- Main bot and Builder: a bot's head with its antenna and a star for the main one. -->
      <template v-else-if="kind === 'set-main-bot'">
        <rect x="10" y="20" width="36" height="30" rx="10" class="mb-menu-art__main" />
        <circle cx="21" cy="34" r="4" class="mb-menu-art__frame" /><circle cx="35" cy="34" r="4" class="mb-menu-art__frame" />
        <path d="M28 20 V12" class="mb-menu-art__line" />
        <path d="M49 8 l2.5 5 5.5 1 -4 4 1 5.5 -5 -2.5 -5 2.5 1 -5.5 -4 -4 5.5 -1z" class="mb-menu-art__accent" />
      </template>
      <!-- Bots' common knowledge: an open book. -->
      <template v-else-if="kind === 'set-knowledge'">
        <path d="M32 18 C24 12 14 12 6 14 V50 C14 48 24 48 32 54 Z" class="mb-menu-art__main" />
        <path d="M32 18 C40 12 50 12 58 14 V50 C50 48 40 48 32 54 Z" class="mb-menu-art__frame" />
        <path d="M38 24 H52 M38 32 H52 M38 40 H48" class="mb-menu-art__line" />
      </template>
      <!-- Recurring tasks: a clock with an arrow going round it. -->
      <template v-else-if="kind === 'set-tasks'">
        <circle cx="32" cy="34" r="20" class="mb-menu-art__main" />
        <path d="M32 22 V34 L40 40" class="mb-menu-art__on-main" />
        <path d="M14 14 A26 26 0 0 1 50 14" class="mb-menu-art__line" />
        <path d="M44 8 L51 14 L43 18 Z" class="mb-menu-art__accent" />
      </template>
      <!-- Vault: a safe, its dial and handle. -->
      <template v-else-if="kind === 'set-vault'">
        <rect x="8" y="10" width="48" height="44" rx="6" class="mb-menu-art__main" />
        <circle cx="30" cy="32" r="11" class="mb-menu-art__frame" />
        <path d="M30 24 V28 M30 36 V40 M22 32 H26 M34 32 H38" class="mb-menu-art__line" />
        <path d="M48 24 V40" class="mb-menu-art__on-main" />
      </template>
      <!-- Spending: a gauge, its needle part way round. -->
      <template v-else-if="kind === 'set-usage'">
        <path d="M8 44 A24 24 0 0 1 56 44 Z" class="mb-menu-art__main" />
        <path d="M32 44 L44 26" class="mb-menu-art__on-main" />
        <circle cx="32" cy="44" r="5" class="mb-menu-art__ink" />
        <path d="M8 52 H56" class="mb-menu-art__line" />
      </template>
      <!-- Mercbot account: two links of a chain. -->
      <template v-else-if="kind === 'set-link'">
        <rect x="6" y="22" width="30" height="20" rx="10" class="mb-menu-art__arrow" />
        <rect x="28" y="22" width="30" height="20" rx="10" class="mb-menu-art__arrow" />
        <circle cx="32" cy="32" r="4" class="mb-menu-art__accent" />
      </template>
      <!-- About: an "i" in a circle. -->
      <template v-else-if="kind === 'set-about'">
        <circle cx="32" cy="32" r="22" class="mb-menu-art__main" />
        <circle cx="32" cy="20" r="3.5" class="mb-menu-art__frame" />
        <path d="M32 29 V45" class="mb-menu-art__on-main" />
      </template>
    </svg>
  </span>
</template>

<style scoped>
.mb-menu-art {
  display: grid;
  flex: none;
  place-items: center;
  width: 64px;
  height: 64px;
  border-radius: 20px;
  background: rgb(var(--v-theme-primary-container));
  --mb-art-main: var(--v-theme-primary);
  --mb-art-frame: var(--v-theme-surface);
}

.mb-menu-art--room,
.mb-menu-art--invite,
.mb-menu-art--thisroom {
  background: rgb(var(--v-theme-secondary-container));
  --mb-art-main: var(--v-theme-secondary);
}

.mb-menu-art--connect,
.mb-menu-art--own {
  background: rgb(var(--v-theme-tertiary-container));
  --mb-art-main: var(--v-theme-tertiary);
}

.mb-menu-art--settings,
.mb-menu-art--classic {
  background: rgb(var(--v-theme-surface-container-highest));
  --mb-art-main: var(--v-theme-on-surface-variant);
}

.mb-menu-art--leave {
  background: rgb(var(--v-theme-error-container));
  --mb-art-main: var(--v-theme-error);
}

/* The menu's tiles for the room's lamp and invitations in secondary, its two finds in neutral. */
.mb-menu-art--mute,
.mb-menu-art--unmute,
.mb-menu-art--invitations,
.mb-menu-art--people,
.mb-menu-art--you,
.mb-menu-art--homefiles,
.mb-menu-art--extra {
  background: rgb(var(--v-theme-secondary-container));
  --mb-art-main: var(--v-theme-secondary);
}

.mb-menu-art--files,
.mb-menu-art--watch,
.mb-menu-art--tasks,
.mb-menu-art--pinned {
  background: rgb(var(--v-theme-tertiary-container));
  --mb-art-main: var(--v-theme-tertiary);
}

.mb-menu-art--find,
.mb-menu-art--search,
.mb-menu-art--dark,
.mb-menu-art--notifications,
.mb-menu-art--help,
.mb-menu-art--install,
.mb-menu-art--signout {
  background: rgb(var(--v-theme-surface-container-highest));
  --mb-art-main: var(--v-theme-on-surface-variant);
}

/* Settings' sections: the person's own and what keeps the home safe in secondary, the bots' machinery in tertiary, the
   plain ones in neutral; the rest in primary. */
.mb-menu-art--set-permissions,
.mb-menu-art--set-vault,
.mb-menu-art--set-link {
  background: rgb(var(--v-theme-secondary-container));
  --mb-art-main: var(--v-theme-secondary);
}

.mb-menu-art--set-computer,
.mb-menu-art--set-website,
.mb-menu-art--set-tasks,
.mb-menu-art--set-usage {
  background: rgb(var(--v-theme-tertiary-container));
  --mb-art-main: var(--v-theme-tertiary);
}

.mb-menu-art--set-general,
.mb-menu-art--set-about {
  background: rgb(var(--v-theme-surface-container-highest));
  --mb-art-main: var(--v-theme-on-surface-variant);
}

.mb-menu-art__main {
  fill: rgb(var(--mb-art-main));
}

.mb-menu-art__frame {
  fill: rgb(var(--mb-art-frame));
}

.mb-menu-art__ink {
  fill: rgb(var(--v-theme-on-surface));
}

.mb-menu-art__line {
  fill: none;
  stroke: rgb(var(--mb-art-main));
  stroke-width: 4;
  stroke-linecap: round;
}

.mb-menu-art__on-main {
  fill: none;
  stroke: rgb(var(--mb-art-frame));
  stroke-width: 4;
  stroke-linecap: round;
}

.mb-menu-art__arrow {
  fill: none;
  stroke: rgb(var(--mb-art-main));
  stroke-width: 5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.mb-menu-art__accent {
  fill: rgb(var(--v-theme-primary));
}

.mb-menu-art__on-accent {
  fill: none;
  stroke: rgb(var(--v-theme-on-primary));
  stroke-width: 3;
  stroke-linecap: round;
}
</style>
