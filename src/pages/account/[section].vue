<route lang="json">
{
  "meta": {
    "guard": {
      "policy": "authenticated"
    },
    "jskit": {
      "title": "Your account",
      "parent": "/"
    }
  }
}
</route>

<script setup>
// One section of Your account (/account/preferences), JSKIT's users/account-settings pattern. Its parent is the
// section list, the account surface's "/", so on a phone or a medium window Up returns to the list; a wide window
// shows the list beside the section. It draws the same bar as the list's page (MercbotAccountPage.vue).
import MercbotAccountPage from "@/components/account/MercbotAccountPage.vue";
</script>

<template>
  <MercbotAccountPage />
</template>
