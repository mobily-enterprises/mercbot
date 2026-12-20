<script setup>
import { computed, ref } from "vue";
import MercbotMenu from "./MercbotMenu.vue";
import MercbotPill from "./MercbotPill.vue";

// A message the bot wrote for the person to send as themselves: an
// editable card with From, In reply to, To and Cc, sent only by Send (or by telling the bot to).
// Once sent it folds into one row that opens again. A Sedna message (D-94) says its team in From, its
// attachments, and, for a reply, that it goes out as a new message that may show outside Sedna's thread.
const props = defineProps({
  message: { type: Object, required: true },
  // Whom the draft is waiting for, when it isn't the person looking (D-46).
  waitingFor: { type: String, default: "" }
});
const emit = defineEmits(["settle", "manage-rules"]);
const body = props.message.body;
const subject = ref(body.subject || "");
const to = ref(body.to || "");
const cc = ref(body.cc || "");
const text = ref(body.text || "");
const pending = body.status === "pending" && !props.waitingFor;
const sending = ref(false);
const open = ref(false);
const isMail = Boolean(body.from || body.subject !== undefined || body.inReplyTo);
const sedna = body.sedna || null;
const kind = sedna ? "Sedna" : isMail ? "Mail" : "Message";
// Where it goes from: a connected mailbox in words, by whose it is, the person's own (by name to anyone else in the chat),
// which the home shares (bug 106), or the home's and who connected it, so the home's mailbox never reads as theirs; its
// address only as what tells it apart (`tellApart`) when its person connected two (the owner, 20 Dec 2026). Else the
// bot's own words for where it would be sent from.
const mailbox = body.mailbox;
const owner = props.waitingFor ? `${props.waitingFor}'s` : "your";
const apart = mailbox?.tellApart ? ` (${mailbox.tellApart})` : "";
const via = mailbox
  ? mailbox.mine
    ? `${owner} ${mailbox.app}${apart}, which the home shares`
    : `the home's ${mailbox.app} ${mailbox.connectedBy} connected${apart}`
  : body.from ? "" : body.via;
// A Send that may or may not have gone (`unsure`): where to look before pressing Send again, the draft's own app or address.
// The page marks the card it shows as soon as that Send's answer comes (useChatActions.js settleDraft), so the note shows
// on the card as it is, what was typed on it kept.
const unsure = computed(() => pending && Boolean(props.message.body.unsure));
const unsureNote = `It isn't known whether the last try went: check Sent in ${sedna ? "Sedna" : body.via || body.from || "the mailbox"} before you press Send again.`;
const attached = (sedna?.files || []).map((path) => String(path).split("/").pop()).join(", ");
const sentText = {
  sent: body.simulated ? `Logged, not sent (test copy) · ${body.to}` : `${sedna ? "Sent from Sedna" : "Sent email"} · ${body.to}`,
  send: `Sent on your OK · ${body.to}`,
  sending: `Sending · ${body.to}`
}[body.status] || "";

function send() {
  if (!text.value.trim() || sending.value) return;
  sending.value = true;
  // If it doesn't go through, the card is ready to try again.
  emit("settle", {
    action: "send",
    text: text.value,
    to: to.value,
    cc: cc.value,
    ...(body.subject !== undefined ? { subject: subject.value } : {})
  }, () => { sending.value = false; });
}

// Discard, sent once until its answer comes; if it doesn't go through, the card is ready to try again.
function discard() {
  if (sending.value) return;
  sending.value = true;
  emit("settle", { action: "discard" }, () => { sending.value = false; });
}
</script>

<template>
  <section class="mb-draft" :class="{ 'mb-draft--folded': !pending && body.status !== 'discarded' }" :aria-label="`Draft to ${body.to}`">
    <p v-if="waitingFor && body.status === 'pending'" class="mb-draft__waiting">Waiting for {{ waitingFor }} to send or discard it</p>
    <template v-if="pending || body.status === 'discarded'">
      <p class="mb-draft__head"><v-icon icon="$mail" size="16" />{{ kind }}<span v-if="body.status === 'discarded'" class="mb-draft__gone">· Discarded, not sent</span></p>
      <p v-if="unsure" class="mb-draft__waiting">{{ unsureNote }}</p>
      <v-text-field v-if="pending && body.subject !== undefined" v-model="subject" class="mb-draft__subject-field" label="Subject" variant="outlined" density="comfortable" hide-details="auto" />
      <p v-else-if="body.subject" class="mb-draft__subject mb-draft__subject--read">{{ body.subject }}</p>
      <dl class="mb-draft__rows">
        <div v-if="body.from" class="mb-draft__row"><dt>From</dt><dd>{{ body.from }}</dd></div>
        <div v-if="body.inReplyTo" class="mb-draft__row"><dt>In reply to</dt><dd>“{{ body.inReplyTo.subject }}” · {{ body.inReplyTo.from }}</dd></div>
        <div class="mb-draft__row">
          <dt>To</dt>
          <dd><v-text-field v-if="pending" v-model="to" class="mb-draft__field" aria-label="To" variant="outlined" density="compact" hide-details /><template v-else>{{ body.to }}</template></dd>
        </div>
        <div v-if="isMail" class="mb-draft__row">
          <dt>Cc</dt>
          <dd><v-text-field v-if="pending" v-model="cc" class="mb-draft__field" placeholder="name@example.com" aria-label="Cc" variant="outlined" density="compact" hide-details /><template v-else>{{ body.cc }}</template></dd>
        </div>
        <div v-if="via" class="mb-draft__row"><dt>Via</dt><dd>{{ via }}</dd></div>
        <div v-if="attached" class="mb-draft__row"><dt>Attached</dt><dd>{{ attached }}</dd></div>
      </dl>
      <p v-if="sedna?.replyTo" class="mb-draft__note">Goes out as a new message with theirs quoted below: Sedna may show it outside that conversation's thread.</p>
      <v-textarea v-if="pending" v-model="text" class="mb-draft__text" rows="7" auto-grow aria-label="Message" variant="outlined" density="comfortable" hide-details="auto" />
      <p v-else class="mb-draft__sent">{{ body.text }}</p>
      <div v-if="pending" class="mb-draft__actions">
        <MercbotMenu location="top start">
          <template #activator="{ props: opener }">
            <button type="button" class="mb-draft__approval" v-bind="opener">Needs approval<v-icon icon="$expand" size="14" /></button>
          </template>
          <template #default="{ menu }">
            <v-list v-bind="menu" density="compact" class="mb-draft__menu">
              <!-- The setting, on here: a checked checkbox that can't be changed from the card. -->
              <v-list-item role="menuitemcheckbox" aria-checked="true" aria-disabled="true" :tabindex="-1" title="Needs approval" disabled>
                <template #append><v-icon icon="$check" size="16" /></template>
              </v-list-item>
              <v-list-item role="menuitem" title="Manage rules" @click="emit('manage-rules')" />
            </v-list>
          </template>
        </MercbotMenu>
        <span class="mb-draft__spacer" />
        <button type="button" class="mb-draft__discard" :aria-disabled="sending" @click="discard">Discard</button>
        <MercbotPill tone="dark" :disabled="!text.trim()" :aria-disabled="sending" :aria-label="sending ? 'Sending' : undefined" @click="send">
          <v-progress-circular v-if="sending" indeterminate size="14" width="2" aria-hidden="true" />
          <template v-else>Send</template>
        </MercbotPill>
      </div>
    </template>
    <template v-else>
      <button type="button" class="mb-draft__fold" :aria-expanded="open" @click="open = !open">
        <v-icon icon="$mail" size="16" />
        <span>{{ kind }}</span>
        <span class="mb-draft__gone">{{ sentText }}</span>
        <v-icon :icon="open ? '$collapse' : '$expand'" size="16" class="mb-draft__chevron" />
      </button>
      <template v-if="open">
        <p v-if="body.subject" class="mb-draft__subject mb-draft__subject--read">{{ body.subject }}</p>
        <dl class="mb-draft__rows">
          <div v-if="body.from" class="mb-draft__row"><dt>From</dt><dd>{{ body.from }}</dd></div>
          <div class="mb-draft__row"><dt>To</dt><dd>{{ body.to }}</dd></div>
          <div v-if="body.cc" class="mb-draft__row"><dt>Cc</dt><dd>{{ body.cc }}</dd></div>
          <div v-if="attached" class="mb-draft__row"><dt>Attached</dt><dd>{{ attached }}</dd></div>
        </dl>
        <p class="mb-draft__sent">{{ body.text }}</p>
      </template>
    </template>
  </section>
</template>

<style scoped>
.mb-draft {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 460px;
  padding: 16px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
}

.mb-draft--folded {
  padding: 8px 12px;
}

.mb-draft__head,
.mb-draft__fold {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-draft__fold {
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.mb-draft__gone {
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-draft__chevron {
  margin-left: auto;
}

.mb-draft__subject {
  width: 100%;
  margin: 0;
  padding: 4px 0;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 15px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-surface));
}

.mb-draft__rows {
  display: flex;
  flex-direction: column;
  margin: 0;
}

.mb-draft__row {
  display: flex;
  gap: 10px;
  align-items: baseline;
  padding: 6px 0;
  border-top: 1px solid rgb(var(--v-theme-outline-variant));
  font-size: 13px;
}

.mb-draft__row:last-child {
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
}

.mb-draft__row dt {
  flex: none;
  width: 76px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-draft__row dd {
  flex: 1;
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}

.mb-draft__field {
  width: 100%;
}

.mb-draft__text {
  width: 100%;
}

.mb-draft__subject-field {
  margin-bottom: 8px;
}

.mb-draft__waiting {
  margin: 0 0 6px;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-draft__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.mb-draft__spacer {
  flex: 1;
}

.mb-draft__approval,
.mb-draft__discard {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 0;
  border: 0;
  background: transparent;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
  cursor: pointer;
}

/* While Send or Discard is on its way: both stay in reach of the keyboard, and look held. */
.mb-draft__discard[aria-disabled="true"] {
  cursor: default;
  opacity: 0.38;
}

.mb-draft__fold:focus-visible,
.mb-draft__approval:focus-visible,
.mb-draft__discard:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-draft__note {
  margin: 0;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-draft__sent {
  margin: 0;
  font-size: 14px;
  line-height: 20px;
  white-space: pre-wrap;
}
</style>
