<script setup>
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import { homeInitial, homeTileStyle, roleLabel, useInvitations } from "./homesApi.js";

// The Invitation card (amazing mode, D-322; plan item 6, design C-HOME-03): the homes that invited the person, each with
// its role, No thanks and Join, on the shared frame, so in amazing mode a card in the chat. It answers as the home
// switcher's invitations do (MercbotHomeInvitations.vue, useInvitations): one answer at a time, its button saying so
// meanwhile; Join goes to the home joined (`go`, its address) and the card closes; No thanks leaves it for the next one,
// and closes it once none is left; a refusal says the server's words under its home.
defineProps({
  open: { type: Boolean, required: true }
});
const emit = defineEmits(["close", "go"]);
const { invitations, answering, refusals, answerInvitation } = useInvitations();

/** Whether an answer to this invitation is on its way. */
const busy = (invitation) => answering.value?.token === invitation.token;

/**
 * Join or No thanks pressed on an invitation.
 * @param {{ token: string, slug: string }} invitation
 * @param {"accept" | "refuse"} decision
 */
async function answer(invitation, decision) {
  if (!(await answerInvitation(invitation, decision))) return;
  if (decision === "accept") {
    emit("go", invitation.slug);
    emit("close");
  } else if (!invitations.value.length) emit("close");
}
</script>

<template>
  <MercbotDialogFrame :open="open" title="Invitations" :frame="{ class: 'mb-invitation-card' }" @close="emit('close')">
    <p v-if="!invitations.length" class="mb-invitation-card__none">No invitations are waiting for you.</p>
    <ul v-else class="mb-invitation-card__list">
      <li v-for="invitation in invitations" :key="invitation.id" class="mb-invitation-card__home">
        <span class="mb-invitation-card__tile" :style="homeTileStyle(invitation)" aria-hidden="true">{{ homeInitial(invitation) }}</span>
        <span class="mb-invitation-card__text">
          <span class="mb-invitation-card__name">{{ invitation.name }}</span>
          <span class="mb-invitation-card__role">Invited you as {{ roleLabel(invitation.role) }}</span>
        </span>
        <v-alert v-if="refusals[invitation.token]" type="error" variant="tonal" density="compact" class="mb-invitation-card__refusal">
          {{ refusals[invitation.token] }}
        </v-alert>
        <span class="mb-invitation-card__actions">
          <v-btn
            v-pending="busy(invitation) && answering.decision === 'refuse'"
            :aria-disabled="busy(invitation) ? 'true' : undefined"
            variant="text"
            :aria-label="`No thanks to ${invitation.name}`"
            @click="answer(invitation, 'refuse')"
          >
            No thanks
          </v-btn>
          <v-btn
            v-pending="busy(invitation) && answering.decision === 'accept'"
            :aria-disabled="busy(invitation) ? 'true' : undefined"
            variant="flat"
            color="primary"
            :aria-label="`Join ${invitation.name}`"
            @click="answer(invitation, 'accept')"
          >
            Join
          </v-btn>
        </span>
      </li>
    </ul>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-invitation-card__none {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-invitation-card__list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.mb-invitation-card__home {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  gap: 4px 12px;
}

.mb-invitation-card__tile {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  font-size: 18px;
  font-weight: 600;
}

.mb-invitation-card__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.mb-invitation-card__name {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-invitation-card__role {
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-invitation-card__refusal,
.mb-invitation-card__actions {
  grid-column: 1 / -1;
}

.mb-invitation-card__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
