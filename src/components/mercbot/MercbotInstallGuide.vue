<script setup>
import { computed } from "vue";
import iconUrl from "../../../favicon.svg";
import { useAppInstall } from "./appInstall.js";
import { useReturnFocus } from "./useReturnFocus.js";

// How to install Mercbot where the browser has no sheet of its own to show (D-133, D-157), once for the whole app, as
// the install section, the account menu's Install app and Settings open it: on an iPhone or iPad, Safari's Share → Add
// to Home Screen; anywhere else (Firefox, a private or incognito tab, which can't install apps, or a browser that
// hasn't offered it yet), the browser's own menu, from a normal tab. Also how to allow notifications again once the
// browser was told no ("blocked"): a page can't ask again, so the steps are this browser's own site settings.
const app = useAppInstall();
const guide = computed(() => app.state.guide);
// Where this browser keeps a site's notifications: the installed app's own menu, Safari's Settings, Firefox's or
// Chrome's (and Edge's) site controls beside the address.
const unblockIn = computed(() => {
  if (app.state.installed && !app.state.apple) return "app";
  if (app.state.apple) return "apple";
  return { Safari: "safari", Firefox: "firefox" }[app.state.browser] || "chrome";
});
const open = computed({
  get: () => Boolean(guide.value),
  set: (value) => !value && app.closeGuide()
});
useReturnFocus(open);
</script>

<template>
  <v-dialog v-model="open" width="360" scrim="scrim" :opacity="0.5">
    <div class="mb-app-guide">
      <button type="button" class="mb-app-guide__close" aria-label="Close" @click="open = false">
        <v-icon icon="$close" size="16" />
      </button>
      <img :src="iconUrl" alt="" width="56" height="56" class="mb-app-guide__icon">
      <template v-if="guide === 'apple'">
        <p class="mb-app-guide__title">Add Mercbot to your Home Screen</p>
        <ol class="mb-app-guide__steps">
          <li><span>Tap <strong>Share</strong></span><v-icon icon="$iosShare" size="18" /><span>in Safari's toolbar.</span></li>
          <li><span>Choose <strong>Add to Home Screen</strong></span><v-icon icon="$add" size="18" /></li>
          <li><span>Tap <strong>Add</strong>, then open Mercbot from your Home Screen.</span></li>
        </ol>
        <p class="mb-app-guide__note">Notifications on an iPhone or iPad work once Mercbot is on your Home Screen.</p>
      </template>
      <template v-else-if="guide === 'blocked'">
        <p class="mb-app-guide__title">Allow notifications for Mercbot</p>
        <ol class="mb-app-guide__steps" data-testid="unblock-steps">
          <template v-if="unblockIn === 'app'">
            <li><span>Open Mercbot's menu</span><v-icon icon="$moreVert" size="18" /><span>at the top of its window.</span></li>
            <li><span>Choose <strong>App info</strong> or <strong>Site settings</strong>.</span></li>
            <li><span>Set <strong>Notifications</strong> to <strong>Allow</strong>.</span></li>
          </template>
          <template v-else-if="unblockIn === 'apple'">
            <li><span>Open the <strong>Settings</strong> app, then <strong>Notifications</strong>.</span></li>
            <li><span>Find <strong>Mercbot</strong> and turn on <strong>Allow Notifications</strong>.</span></li>
            <li><span>Open Mercbot again.</span></li>
          </template>
          <template v-else-if="unblockIn === 'safari'">
            <li><span>In Safari's menu, choose <strong>Settings</strong>, then <strong>Websites</strong>.</span></li>
            <li><span>Choose <strong>Notifications</strong>, find Mercbot and set it to <strong>Allow</strong>.</span></li>
            <li><span>Reload Mercbot</span><v-icon icon="$refresh" size="18" /></li>
          </template>
          <template v-else-if="unblockIn === 'firefox'">
            <li><span>Click the icon at the left of the address bar.</span></li>
            <li><span>Next to <strong>Notifications: Blocked</strong>, click the <strong>×</strong> to clear it.</span></li>
            <li><span>Reload Mercbot</span><v-icon icon="$refresh" size="18" /><span>and choose <strong>Turn on</strong>.</span></li>
          </template>
          <template v-else>
            <li><span>Click the icon at the left of the address bar.</span></li>
            <li><span>Turn on <strong>Notifications</strong>, or choose <strong>Site settings</strong> and set them to <strong>Allow</strong>.</span></li>
            <li><span>Reload Mercbot</span><v-icon icon="$refresh" size="18" /></li>
          </template>
        </ol>
        <p class="mb-app-guide__note">Once notifications are blocked, a website can't ask again: only the browser can allow them.</p>
      </template>
      <template v-else>
        <p class="mb-app-guide__title">Install Mercbot from your browser's menu</p>
        <ol class="mb-app-guide__steps">
          <li><span>Open Mercbot in a normal tab: a private or incognito tab can't install apps.</span></li>
          <li><span>Open the browser's menu</span><v-icon icon="$moreVert" size="18" /></li>
          <li><span>Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</span></li>
        </ol>
        <p class="mb-app-guide__note">Already installed? Open Mercbot from its icon on your home screen.</p>
      </template>
      <v-btn variant="text" color="primary" block @click="open = false">Done</v-btn>
    </div>
  </v-dialog>
</template>

<style scoped>
.mb-app-guide {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 24px;
  border-radius: 16px;
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface));
  text-align: center;
}

.mb-app-guide__close {
  position: absolute;
  top: 10px;
  right: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 14px;
  background: transparent;
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: pointer;
}

.mb-app-guide__close:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-app-guide__icon {
  flex: none;
  border-radius: 12px;
}

.mb-app-guide__title {
  margin: 12px 0 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 24px;
}

.mb-app-guide__steps {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 16px 0 12px;
  padding: 0 0 0 20px;
  font-size: 14px;
  line-height: 22px;
  text-align: left;
}

.mb-app-guide__steps li span + .v-icon,
.mb-app-guide__steps li .v-icon + span {
  margin-left: 6px;
}

.mb-app-guide__steps .v-icon {
  vertical-align: -3px;
  color: rgb(var(--v-theme-primary));
}

.mb-app-guide__note {
  margin: 0 0 16px;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
