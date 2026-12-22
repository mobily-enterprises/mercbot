<script setup>
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotSettingsNotifications from "./MercbotSettingsNotifications.vue";

// Notifications as a card (amazing mode, D-322): Your account → Notifications (MercbotSettingsNotifications.vue), the
// same section and the same saves, on the shared dialog frame, which shows it as a card in the chat where the shell
// gives it a place for cards and as a dialog anywhere else. Its body is made afresh each time it opens, so it reads the
// settings again. What the section says to the shell (`notify`) goes on to the view that opened it.
const open = defineModel({ type: Boolean, default: false });
const emit = defineEmits(["notify"]);
</script>

<template>
  <MercbotDialogFrame :open="open" title="Notifications" :width="560" :frame="{ class: 'mb-notifications-card' }" @close="open = false">
    <MercbotSettingsNotifications @notify="emit('notify', $event)" />
  </MercbotDialogFrame>
</template>
