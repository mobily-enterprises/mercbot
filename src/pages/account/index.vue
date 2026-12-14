<route lang="json">
{
  "meta": {
    "guard": {
      "policy": "authenticated"
    },
    "jskit": {
      "title": "Your account",
      "parent": {
        "surface": "start",
        "path": "/"
      }
    }
  }
}
</route>

<script setup>
// Your account, the list of its sections (each section is a page of its own, [section].vue), opened from the account
// menu. Its parent is Mercbot's start, which opens the home the person used last, or their first, so Up leads back to
// the homes. The page draws its own bar (MercbotAccountPage.vue): the app sign-in and link hand-offs beside it on the
// account surface stay full-screen pages of their own, so the bar is in each page rather than in an account layout.
// The surface comes from the account pages root (config/public.js).
import MercbotAccountPage from "@/components/account/MercbotAccountPage.vue";
</script>

<template>
  <MercbotAccountPage />
</template>
