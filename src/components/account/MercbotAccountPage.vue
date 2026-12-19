<script setup>
import { computed } from "vue";
import { useRoute } from "vue-router";
import ShellPageActionsTarget from "@jskit-ai/shell-web/client/components/ShellPageActionsTarget";
import ShellPageTitle from "@jskit-ai/shell-web/client/components/ShellPageTitle";
import ShellUpButton from "@jskit-ai/shell-web/client/components/ShellUpButton";
import { useShellAppBar } from "@jskit-ai/shell-web/client/composables/useShellAppBar";
import { useShellWindowSizeClass } from "@jskit-ai/shell-web/client/composables/useShellWindowSizeClass";
import AccountSettingsClientElement from "@jskit-ai/users-web/client/components/AccountSettingsClientElement";
import { useAccountTheme } from "./accountTheme.js";

// Your account (/account, and each section's page /account/<section>): the person's own profile, preferences and the
// sections other parts add (`settings.sections` placements, src/placement.js), in Mercbot's own frame, as the home's
// Files page draws it: one bar with the page's way out, its title and its actions, over the content. JSKIT's account
// settings draw the list and the open section (AccountSettingsClientElement): beside each other on a wide window, the
// list then one section at a time on a phone. The way out is JSKIT's: the bar's Up arrow, back to the home the person
// came from (or Mercbot's start, which opens the home they used last, or their first), or to the list from a section
// open alone; on a wide window, where the list and the open section are one screen, the same button is its close (X),
// which leaves that screen the same way. The bar is this page's, so it calls useShellAppBar (the account surface has
// no layout).
useShellAppBar();
const route = useRoute();
const { isExpanded, isLarge } = useShellWindowSizeClass();
// A section open alone (a phone or a medium window) is titled by the section, as JSKIT titles it; the list, alone or
// beside the open section, is Your account.
const sectionAlone = computed(() => !(isExpanded.value || isLarge.value) && Boolean(route.params?.section));
// The page wears the home's look (accountTheme.js), its dialogs and menus too, however the person came.
const { themeName } = useAccountTheme();
</script>

<template>
  <v-theme-provider :theme="themeName" with-background class="mb-account-page">
    <header class="mb-account-page__bar">
      <ShellUpButton />
      <div class="mb-account-page__headline">
        <ShellPageTitle v-slot="{ title }">{{ sectionAlone ? title : "Your account" }}</ShellPageTitle>
      </div>
      <ShellPageActionsTarget />
    </header>
    <main class="mb-account-page__main">
      <AccountSettingsClientElement />
    </main>
  </v-theme-provider>
</template>

<style scoped>
.mb-account-page {
  min-height: 100vh;
  background: rgb(var(--v-theme-background));
}

.mb-account-page__bar {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 64px;
  padding: 8px 16px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
  background: rgb(var(--v-theme-surface));
}

/* The title takes the room the bar's items leave, and gives it up before the actions are clipped. */
.mb-account-page__headline {
  flex: 1 1 auto;
  min-width: 0;
}

.mb-account-page__main {
  max-width: 1040px;
  padding: 24px;
}

@media (max-width: 599px) {
  .mb-account-page__bar {
    padding: 8px 4px;
  }

  .mb-account-page__main {
    padding: 16px;
  }
}
</style>
