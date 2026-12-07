<script setup>
import { computed, ref, watch } from "vue";
import iconUrl from "../../../favicon.svg";
import { useAppInstall } from "./appInstall.js";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";

// How to install Mercbot where the browser has no sheet of its own to show (D-133, D-157), once for the whole app, as
// the install section, the account menu's Install app and Settings open it: on an iPhone or iPad, Safari's Share → Add
// to Home Screen; anywhere else (Firefox, a private or incognito tab, which can't install apps, or a browser that
// hasn't offered it yet), the browser's own menu, from a normal tab, with Install: on Android, Add to Home screen's Create
// shortcut makes a shortcut the browser opens, its own logo first, where Install makes Mercbot an app of its own. Also how to allow notifications again once the
// browser was told no ("blocked"): a page can't ask again, so the steps are this browser's own site settings, or inside
// a phone app the phone's own Settings.
// It is drawn in the shared dialog frame (docs/ui-style.md, section 6), which gives the focus back as it closes; the
// guide shown stays while it fades out, rather than turning into another as the state clears.
const app = useAppInstall();
const guide = ref(app.state.guide);
watch(() => app.state.guide, (shown) => { if (shown) guide.value = shown; });
const TITLES = { apple: "Add Mercbot to your Home Screen", blocked: "Allow notifications for Mercbot" };
const title = computed(() => TITLES[guide.value] || "Install Mercbot from your browser's menu");
// Where this browser keeps a site's notifications: the installed app's own menu, Safari's Settings, Firefox's or
// Chrome's (and Edge's) site controls beside the address.
const unblockIn = computed(() => {
  if (app.state.native) return app.state.apple ? "iphone" : "android";
  if (app.state.installed && !app.state.apple) return "app";
  if (app.state.apple) return "apple";
  return { Safari: "safari", Firefox: "firefox" }[app.state.browser] || "chrome";
});
const open = computed(() => Boolean(app.state.guide));
const close = () => app.closeGuide();
</script>

<template>
  <MercbotDialogFrame :open="open" :title="title" scrim="scrim" :opacity="0.5" @close="close">
    <div class="mb-app-guide">
      <img :src="iconUrl" alt="" width="56" height="56" class="mb-app-guide__icon">
      <template v-if="guide === 'apple'">
        <ol class="mb-app-guide__steps">
          <li><span>Tap <strong>Share</strong></span><v-icon icon="$iosShare" size="18" /><span>in Safari's toolbar.</span></li>
          <li><span>Choose <strong>Add to Home Screen</strong></span><v-icon icon="$add" size="18" /></li>
          <li><span>Tap <strong>Add</strong>, then open Mercbot from your Home Screen.</span></li>
        </ol>
        <p class="mb-app-guide__note">Notifications on an iPhone or iPad work once Mercbot is on your Home Screen.</p>
      </template>
      <template v-else-if="guide === 'blocked'">
        <ol class="mb-app-guide__steps" data-testid="unblock-steps">
          <template v-if="unblockIn === 'android'">
            <li><span>Open your phone's <strong>Settings</strong>, then <strong>Apps</strong>.</span></li>
            <li><span>Choose <strong>Mercbot</strong>, then <strong>Notifications</strong>.</span></li>
            <li><span>Turn on <strong>Allow notifications</strong>, then come back to Mercbot.</span></li>
          </template>
          <template v-else-if="unblockIn === 'iphone'">
            <li><span>Open the <strong>Settings</strong> app, then <strong>Notifications</strong>.</span></li>
            <li><span>Find <strong>Mercbot</strong> and turn on <strong>Allow Notifications</strong>.</span></li>
            <li><span>Come back to Mercbot.</span></li>
          </template>
          <template v-else-if="unblockIn === 'app'">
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
        <p v-if="app.state.native" class="mb-app-guide__note">Once notifications are blocked, an app can't ask again: only the phone's Settings can allow them.</p>
        <p v-else class="mb-app-guide__note">Once notifications are blocked, a website can't ask again: only the browser can allow them.</p>
      </template>
      <template v-else>
        <ol class="mb-app-guide__steps">
          <li><span>Open Mercbot in a normal tab: a private or incognito tab can't install apps.</span></li>
          <li><span>Open the browser's menu</span><v-icon icon="$moreVert" size="18" /></li>
          <li><span>Choose <strong>Install app</strong>, or <strong>Add to Home screen</strong> and then <strong>Install</strong>. Not <strong>Create shortcut</strong>: a shortcut opens in the browser first.</span></li>
        </ol>
        <p class="mb-app-guide__note">Already installed? Open Mercbot from its icon on your home screen. If it shows the browser's logo before Mercbot's, it's a shortcut: remove it and install Mercbot as above.</p>
      </template>
    </div>
    <template #actions>
      <MercbotPill tone="dark" @click="close">Done</MercbotPill>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-app-guide {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.mb-app-guide__icon {
  flex: none;
  border-radius: 12px;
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
  margin: 0;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
  text-align: center;
}
</style>
