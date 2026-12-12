<script setup>
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { homeInitial, homeTileStyle, roleLabel } from "./homesApi.js";

// The homes that invited the person, at the top of the home switcher's Your homes (MercbotHomeSwitcher.vue), each with
// its role and Reject and Accept, named for its home. While an answer is on its way its button says so and neither of
// that home's buttons takes another press, keeping focus; a refusal shows the server's words under its home, and its
// buttons are back. `answering` is the answer on its way ({ token, decision }) or null, `refusals` the server's words by
// token, `idPrefix` makes each button's id, which the switcher moves focus to. In the switcher's menu they are a group
// named Invitations of menu items, each described by its home and the role it was invited as.
const props = defineProps({
  invitations: { type: Array, required: true },
  answering: { type: Object, default: null },
  refusals: { type: Object, required: true },
  idPrefix: { type: String, required: true }
});
const emit = defineEmits(["answer"]);
/** Whether an answer to this invitation is on its way. */
const busy = (invitation) => props.answering?.token === invitation.token;
/** A button's words: what it does, or that it's doing it. */
const words = (invitation, decision, label, doing) => (busy(invitation) && props.answering.decision === decision ? doing : label);
</script>

<template>
  <ul class="mb-invites" role="group" aria-label="Invitations">
    <li v-for="invitation in invitations" :key="invitation.id" class="mb-invite" role="none">
      <div class="mb-invite__home">
        <span class="mb-invite__tile" :style="homeTileStyle(invitation)">{{ homeInitial(invitation) }}</span>
        <span :id="`${idPrefix}-invitation-${invitation.id}-home`" class="mb-invite__text">
          <span class="mb-invite__name">{{ invitation.name }}</span>
          <span class="mb-invite__role">Invited you as {{ roleLabel(invitation.role) }}</span>
        </span>
      </div>
      <v-alert v-if="refusals[invitation.token]" type="error" variant="tonal" density="compact" class="mb-invite__refusal">
        {{ refusals[invitation.token] }}
      </v-alert>
      <div class="mb-invite__actions">
        <v-btn
          :id="`${idPrefix}-invitation-${invitation.id}-reject`"
          v-pending="busy(invitation)"
          :aria-disabled="busy(invitation) ? 'true' : undefined"
          variant="text"
          role="menuitem"
          :aria-label="`Reject the invitation to ${invitation.name}`"
          :aria-describedby="`${idPrefix}-invitation-${invitation.id}-home`"
          @click="emit('answer', invitation, 'refuse')"
        >
          {{ words(invitation, "refuse", "Reject", "Rejecting…") }}
        </v-btn>
        <v-btn
          :id="`${idPrefix}-invitation-${invitation.id}-accept`"
          v-pending="busy(invitation)"
          :aria-disabled="busy(invitation) ? 'true' : undefined"
          variant="text"
          color="primary"
          role="menuitem"
          :aria-label="`Accept the invitation to ${invitation.name}`"
          :aria-describedby="`${idPrefix}-invitation-${invitation.id}-home`"
          @click="emit('answer', invitation, 'accept')"
        >
          {{ words(invitation, "accept", "Accept", "Accepting…") }}
        </v-btn>
      </div>
    </li>
  </ul>
</template>

<style scoped>
.mb-invites {
  margin: 0 0 4px;
  padding: 0;
  list-style: none;
}

.mb-invite {
  padding: 6px 12px 0;
}

.mb-invite__home {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.mb-invite__tile {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
}

.mb-invite__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  font-size: 14px;
}

.mb-invite__name {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-invite__role {
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-invite__refusal {
  margin-top: 6px;
  font-size: 12px;
}

.mb-invite__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
