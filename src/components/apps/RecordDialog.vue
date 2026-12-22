<script setup>
import { computed, reactive, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import SelectField from "@jskit-ai/http-web/client/components/SelectField";
import { calculate, formulaRecord, idOfValue, isCalculated, isFileField, isLookup, isMultiple, isRollup, isSequence, isWorkedOut, limitProblem, showValue, typedTimeProblem, valuesIn } from "@local/apps/shared";
import { appsApi, errorText } from "./appsApi.js";
import { useLinkPickers } from "./linkPickers.js";
import { EMAIL, SHARED_TYPES, TEXT_INPUT, inputOf, personChoices, storedOf } from "./fieldValues.js";
import RecordFileField from "./RecordFileField.vue";
import AppColourField from "./AppColourField.vue";
import AppRating from "./AppRating.vue";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { useReturnFocus } from "../mercbot/useReturnFocus.js";
import { saidByServer } from "../mercbot/accountApi.js";
import MercbotDialogFrame from "../mercbot/MercbotDialogFrame.vue";
import MercbotPill from "../mercbot/MercbotPill.vue";
import MercbotSwitch from "../mercbot/MercbotSwitch.vue";

// Adding or editing one record in the Data tab (D-35). Inputs follow the field types; links pick a
// record of the target table, searched on the server as the person types. Calculated fields (D-78)
// show what they work out to from the values typed, and are never typed in. The server checks every
// value again. A file or picture (D-130) is uploaded once the record is saved, as the server stores it at the record's place;
// only taking one away is part of the save itself. A new record whose file fails or is cancelled is taken away again
// (the person's choice, 28 Nov): nothing is saved half-done, and the dialog keeps its values and the file, with Try again.
const props = defineProps({
  open: { type: Boolean, default: false },
  table: { type: Object, default: null },
  tables: { type: Array, default: () => [] },
  record: { type: Object, default: null },
  // The home's people ({ id, name }), for person fields.
  people: { type: Array, default: () => [] }
});
useReturnFocus(() => props.open);
// `changed`: the record was saved, but a file after it failed: the table reads it again while the dialog stays open.
const emit = defineEmits(["update:open", "saved", "changed"]);

const draft = reactive({});
// The files chosen for file and picture fields, by field id, uploaded after the save.
const chosen = reactive({});
// The record this dialog made, when a file then failed to upload and it couldn't be taken away again: saving again
// saves onto it, never a second record.
const made = ref(null);
// Why a file chosen didn't go on once the record was saved, by field id, shown under its field.
const fileProblems = reactive({});
// The records that link to this one (D-130), by table: a contact's to-dos, events and deals. Read when it opens.
const related = ref([]);
const relatedLoading = ref(false);
// The read failed: Related says so, with Try again. Only the latest read counts, for the record open now.
// Why the records linked to this one didn't load (the shared rule), or "".
const relatedFailed = ref("");
let relatedRead = 0;
const paths = usePaths();
const titleOf = (group, record) => {
  const value = record[group.table.titleFieldId];
  return value && typeof value === "object" ? value.label : value || `#${record.id}`;
};
async function loadRelated(record) {
  const read = ++relatedRead;
  related.value = [];
  relatedFailed.value = "";
  relatedLoading.value = Boolean(record);
  if (!record) return;
  try {
    const { groups } = await appsApi.relatedRecords(props.table.key, record.id);
    if (read === relatedRead) related.value = groups;
  } catch (error) {
    if (read === relatedRead) relatedFailed.value = saidByServer(error, "The records linked to this one didn't load.");
  } finally {
    if (read === relatedRead) relatedLoading.value = false;
  }
}
const links = useLinkPickers();
const saving = ref(false);
const problem = ref("");
const fields = computed(() => (props.table?.fields || []).filter((field) => !field.obsolete && !isWorkedOut(field)));
const calculatedFields = computed(() => (props.table?.fields || []).filter((field) => !field.obsolete && isCalculated(field)));
// Calculated fields, roll-ups (D-140), sequence numbers and lookups (D-334), shown as they are worked out, never typed in.
const workedOutFields = computed(() => (props.table?.fields || []).filter((field) => !field.obsolete && isWorkedOut(field)));
const workedOut = (field) => (isRollup(field) || isSequence(field) || isLookup(field) ? (props.record?.[field.id] ?? null) : worked.value[field.key]);
const workedHint = (field) => {
  const { measure, from } = field.options?.rollup || {};
  // A streak or today roll-up (D-334) is worked out for today as the record is read.
  if (measure === "streak") return `Days in a row, up to today, with ${from} records linked to this one`;
  if (measure === "today") return `Whether a ${from} record linked to this one falls today`;
  if (isRollup(field)) return `The ${measure} of the ${from} records linked to this one`;
  if (isSequence(field)) return "Numbered by the app as each record is added";
  if (isLookup(field)) return `Looked up: ${field.options.field} of the record ${field.options.link} links to`;
  return `Calculated: ${field.options.formula}`;
};
const labelOf = (field) => field.label + (field.options?.required ? " *" : "");

/** Whether a field holding several files (D-334) keeps fewer than its record holds: a file was taken off. */
const filesTakenOff = (field, record) => {
  const kept = new Set(valuesIn(field, draft[field.id]).map((file) => file?.path));
  return valuesIn(field, record?.[field.id]).some((file) => !kept.has(file?.path));
};

const toInput = (field, value) => {
  if (SHARED_TYPES.has(field.type)) return inputOf(field, value);
  // A link holding several (D-334): its records' ids.
  if (field.type === "link" && isMultiple(field)) return valuesIn(field, value).map(idOfValue);
  if (value === null || value === undefined) return field.type === "yesno" ? false : null;
  if (field.type === "money") return String(Number(value) / 100);
  if (field.type === "link") return value.id;
  return value;
};
const toStored = (field, value) => {
  if (SHARED_TYPES.has(field.type)) return storedOf(field, value);
  if (value === "" || value === undefined) return null;
  if (field.type === "money") return value === null ? null : Math.round(Number(value) * 100);
  if (field.type === "number") return value === null ? null : Number(value);
  return value;
};

watch(() => [props.open, props.record], () => {
  if (!props.open) return;
  problem.value = "";
  for (const key of Object.keys(draft)) delete draft[key];
  for (const key of Object.keys(chosen)) delete chosen[key];
  for (const key of Object.keys(fileProblems)) delete fileProblems[key];
  made.value = null;
  for (const field of fields.value) draft[field.id] = toInput(field, props.record?.[field.id]);
  loadRelated(props.record);
  links.open(fields.value, props.tables, props.record);
}, { immediate: true });

const problemOf = (field) => {
  const value = draft[field.id];
  if (isFileField(field)) return field.options?.required && !value && !chosen[field.id] ? `${field.label} is required` : "";
  if (field.options?.required && (value === null || value === "" || (Array.isArray(value) && !value.length))) return `${field.label} is required`;
  if (field.type === "email" && value && !EMAIL.test(value)) return "Enter a valid email";
  if (["number", "money"].includes(field.type) && value !== null && value !== "" && !Number.isFinite(Number(value))) return "Enter a number";
  if (typedTimeProblem(field, value)) return typedTimeProblem(field, value);
  // The field's own min, max and pattern (D-140), as the server checks them.
  const limit = limitProblem(field, toStored(field, value));
  return limit ? `${field.label} ${limit}` : "";
};
const valid = computed(() => fields.value.every((field) => !problemOf(field)));
const worked = computed(() => {
  if (!calculatedFields.value.length) return {};
  const typed = Object.fromEntries(fields.value.map((field) => [field.key, toStored(field, draft[field.id])]));
  return calculate(props.table, formulaRecord(props.table, typed));
});

// The file going up as the record saves, how much of it has gone, which its card shows, and how to stop it (Cancel).
const sending = reactive({ field: "", percent: null, stop: null });

async function save() {
  saving.value = true;
  problem.value = "";
  for (const key of Object.keys(fileProblems)) delete fileProblems[key];
  let wrote = false;
  try {
    // A file field is sent only to take its file away, or (holding several, D-334) the files it keeps once one is taken
    // off; a new file goes up on its own once the record exists.
    const record = props.record || made.value;
    const sent = fields.value.filter((field) => !isFileField(field) || (isMultiple(field) ? filesTakenOff(field, record) : record?.[field.id] && !draft[field.id]));
    const values = Object.fromEntries(sent.map((field) => [field.id, toStored(field, draft[field.id])]));
    let saved = record ? await appsApi.updateRecord(props.table.key, record.id, values) : await appsApi.createRecord(props.table.key, values);
    wrote = true;
    const isNew = !record;
    made.value = props.record ? null : saved;
    // Each chosen file in turn; a field holding several adds its chosen ones one after another, each onto its list.
    for (const [field, file] of fields.value.flatMap((entry) => valuesIn(entry, chosen[entry.id]).map((each) => [entry, each]))) {
      const stop = new AbortController();
      Object.assign(sending, { field: field.id, percent: null, stop });
      try {
        saved = await appsApi.attachFile(props.table.key, saved.id, field.id, file, (percent) => {
          sending.percent = percent;
        }, stop.signal);
      } catch (error) {
        fileProblems[field.id] = error?.cancelled ? "Cancelled." : errorText(error, "That file didn't upload.");
        // A new record goes again: nothing is saved half-done, and Save adds it whole. One that can't stays, and Save
        // saves onto it.
        if (isNew && (await appsApi.obsoleteRecord(props.table.key, saved.id).then(() => true, () => false))) {
          made.value = null;
          problem.value = "Nothing was saved: the file marked above didn't go up.";
        } else {
          problem.value = "The record is saved; the file marked above didn't go on.";
        }
        emit("changed");
        return;
      }
      made.value = props.record ? null : saved;
      draft[field.id] = saved[field.id];
      chosen[field.id] = isMultiple(field) ? chosen[field.id].slice(1) : null;
    }
    emit("saved", saved);
    emit("update:open", false);
  } catch (error) {
    problem.value = errorText(error, "Saving didn't work.");
    if (wrote) emit("changed");
  } finally {
    saving.value = false;
    Object.assign(sending, { field: "", stop: null });
  }
}
</script>

<template>
  <MercbotDialogFrame :open="open" :title="!table ? '' : record ? `Edit ${table.label}` : `New in ${table.label}`" :width="560" @close="emit('update:open', false)">
    <template v-if="table">
      <template v-for="field in fields" :key="field.id">
        <!-- readable-check: allow selection-field - data: a choice field's options are part of its table's definition, which the dialog was given -->
        <v-select v-if="field.type === 'choice'" v-model="draft[field.id]" :items="field.options?.choices || []" :label="labelOf(field)" :error-messages="problemOf(field)" variant="outlined" density="comfortable" clearable />
        <SelectField v-else-if="field.type === 'link'" v-model="draft[field.id]" :items="links.choices[field.id] || []" :loading="Boolean(links.loading[field.id])" searchable no-filter :multiple="isMultiple(field)" :chips="isMultiple(field)" :closable-chips="isMultiple(field)" :label="labelOf(field)" :error-messages="problemOf(field) || links.problem(field.id)" variant="outlined" density="comfortable" clearable @update:search="(text) => links.search(field.id, text, draft[field.id])" />
        <label v-else-if="field.type === 'yesno'" class="record-dialog__switch"><MercbotSwitch v-model="draft[field.id]" :label="field.label" />{{ field.label }}</label>
        <!-- readable-check: allow selection-field - data: the home's people come with the Data tab's tables, read once -->
        <v-select v-else-if="field.type === 'person'" v-model="draft[field.id]" :items="personChoices(people, record?.[field.id])" item-title="name" item-value="id" :multiple="isMultiple(field)" :chips="isMultiple(field)" :closable-chips="isMultiple(field)" :label="labelOf(field)" :error-messages="problemOf(field)" variant="outlined" density="comfortable" clearable />
        <!-- readable-check: allow selection-field - data: a tags field's allowed tags are part of its table's definition, which the dialog was given -->
        <v-combobox v-else-if="field.type === 'tags'" v-model="draft[field.id]" :items="field.options?.choices || []" :label="labelOf(field)" :error-messages="problemOf(field)" multiple chips closable-chips variant="outlined" density="comfortable" />
        <RecordFileField
          v-else-if="isFileField(field)"
          v-model:current="draft[field.id]"
          :chosen="chosen[field.id] || null"
          :field="field"
          :error-messages="problemOf(field)"
          :problem="fileProblems[field.id] || ''"
          :busy="sending.field === field.id"
          :progress="sending.percent"
          :disabled="saving"
          @update:chosen="(file) => { chosen[field.id] = file; delete fileProblems[field.id]; }"
          @cancel="sending.stop?.abort()"
          @retry="save"
        />
        <AppRating v-else-if="field.type === 'rating'" v-model="draft[field.id]" :field="field" :label="labelOf(field)" :error-messages="problemOf(field)" />
        <v-textarea v-else-if="field.type === 'longtext' || field.type === 'address'" v-model="draft[field.id]" :label="labelOf(field)" :error-messages="problemOf(field)" :autocomplete="field.type === 'address' ? 'street-address' : undefined" auto-grow :rows="field.type === 'address' ? 2 : 3" variant="outlined" density="comfortable" />
        <AppColourField v-else-if="field.type === 'colour'" v-model="draft[field.id]" :label="labelOf(field)" :error-messages="problemOf(field)" :required="Boolean(field.options?.required)" />
        <v-text-field
          v-else
          v-model="draft[field.id]"
          :type="TEXT_INPUT[field.type] || 'text'"
          :step="field.type === 'money' ? '0.01' : undefined"
          :placeholder="field.type === 'duration' ? '1h30' : undefined"
          :label="labelOf(field)"
          :error-messages="problemOf(field)"
          variant="outlined"
          density="comfortable"
        />
      </template>
      <v-text-field
        v-for="field in workedOutFields"
        :key="field.id"
        :model-value="showValue(field, workedOut(field))"
        :label="field.label"
        :hint="workedHint(field)"
        persistent-hint
        readonly
        variant="outlined"
        density="comfortable"
        class="mb-2"
      />
      <section v-if="record && (relatedLoading || relatedFailed || related.length)" class="mb-4" data-testid="record-related">
        <div class="mb-text-12 text-on-surface-variant mb-2">Related</div>
        <v-skeleton-loader v-if="relatedLoading" type="list-item@2" />
        <p v-else-if="relatedFailed" class="d-flex align-center flex-wrap ga-2 text-on-surface-variant mb-0" role="alert">
          {{ relatedFailed }}
          <v-btn size="small" variant="text" @click="loadRelated(record)">Try again</v-btn>
        </p>
        <div v-for="group in related" v-else :key="group.field.id" class="mb-2">
          <router-link :to="paths.page(`/apps/data/${group.table.key}`)">
            {{ group.table.label }}{{ related.filter((other) => other.table.id === group.table.id).length > 1 ? ` (${group.field.label})` : "" }}
          </router-link>
          <span class="text-on-surface-variant"> · {{ group.total }}</span>
          <div class="d-flex flex-wrap ga-1 mt-1">
            <v-chip v-for="item in group.records" :key="item.id" size="small" variant="tonal">{{ titleOf(group, item) }}</v-chip>
            <span v-if="group.total > group.records.length" class="text-on-surface-variant align-self-center">and {{ group.total - group.records.length }} more</span>
          </div>
        </div>
      </section>
      <v-alert v-if="problem" type="error" variant="tonal" density="compact">{{ problem }}</v-alert>
    </template>
    <template #actions>
      <MercbotPill :disabled="saving" @click="emit('update:open', false)">Cancel</MercbotPill>
      <MercbotPill v-pending="saving" tone="dark" :disabled="!valid" @click="save">Save</MercbotPill>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
/* A yes or no field: the shared switch before its name, on the fields' keyline, 8px between (docs/ui-style.md, section 6). */
.record-dialog__switch {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  margin-bottom: 16px;
  cursor: pointer;
}
</style>
