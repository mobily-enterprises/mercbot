import { computed, inject, reactive } from "vue";
import { useTheme } from "vuetify";
import { fileUrl } from "@/components/mercbot/filesApi.js";
import { firstFile, headingOrder } from "@local/apps/shared";
import { groupRows } from "./appLists.js";
import { FIELD_REFERENCE, dayText, emptyOf, isDay, showValue } from "./appRuntime.js";
import { initialOf } from "./appListItems.js";
import { rowChip } from "./appColours.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// What the parts that show a query's rows share (AppList, AppChips, and the library's record parts, D-177: cards, gallery
// and feed): the rows a screen's query read, a row's scope and what its steps are sent with, the words of a row's
// settings, a row's picture, its headings, the empty words, and a tap's steps on its row (pending while they run). Each
// part draws these in its own layout, and AppList words, groups and runs its rows its own way.

/**
 * @param {{ node: Record<string, any>, path: string }} props The part's node and its place in the screen.
 */
export function useRecordPart(props) {
  /** @type {import("../../types.js").ScreenRuntime} */
  const runtime = inject(APP_SCREEN_KEY);
  const queryName = computed(() => runtime.referenced(props.node.rows));
  const rows = computed(() => (Array.isArray(runtime.data[queryName.value]) ? runtime.data[queryName.value] : []));
  const loading = computed(() => Boolean(queryName.value) && runtime.loading.has(queryName.value));
  const list = computed(() => runtime.lists?.[queryName.value] || { total: null, capped: false, extending: false });
  // A list longer than what's shown ends with Show more, which reads the next page into it.
  const hasMore = computed(() => !loading.value && Number.isInteger(list.value.total) && list.value.total > rows.value.length);
  const rowScope = (record) => runtime.rowScope(props.node.rows, record);
  const sentRow = (record) => {
    const scope = rowScope(record);
    return scope.table === null ? scope.record : (record?.id ?? null);
  };

  // A plain field reference is shown by the field's type (dates, money, links); a formula or plain words as they come.
  function shown(setting, record) {
    const scope = rowScope(record);
    const key = FIELD_REFERENCE.exec(String(setting ?? ""))?.[1];
    const field = key && scope.table?.fields.find((entry) => entry.key === key);
    if (field) return showValue(field, record[key]);
    const result = runtime.evaluate(setting, scope);
    if (result === undefined || result === null) return "";
    return isDay(result) ? dayText(result) : String(result);
  }
  // A setting that isn't given, or says nothing for this row, shows no line.
  const said = (setting, record) => {
    const text = setting === undefined ? "" : shown(setting, record);
    return text === "—" ? "" : text;
  };

  // A picture: a plain reference to a picture field (or a file field holding a picture) gives its address; a picture
  // that can't be read, or none, is null, and the part draws its own placeholder.
  const failed = reactive(new Set());
  function pictureOf(setting, record) {
    if (setting === undefined || !runtime.showsPictures) return null;
    const key = FIELD_REFERENCE.exec(String(setting))?.[1];
    const field = key && rowScope(record).table?.fields.find((entry) => entry.key === key);
    const picture = field && firstFile(field, record[key]); // a field holding several shows its first (D-334)
    const isPicture = field?.type === "image" || (field?.type === "file" && String(picture?.type || "").startsWith("image/"));
    if (!isPicture || !picture?.path || failed.has(picture.path)) return null;
    return { src: fileUrl(null, picture.path, { download: false, chat: null }), name: picture.name, path: picture.path };
  }
  const pictureFailed = (picture) => failed.add(picture.path);

  // A card's or a tile's status chip (D-334), as a list row's: its words and look, worked out once a change of the
  // screen's data, however often the card asks for it; null on a row it says nothing for, or a part with none.
  const theme = useTheme();
  const chips = computed(() => new Map(props.node.chip ? rows.value.map((record) => [record, rowChip(props.node.chip, said(props.node.chip.value, record), {
    evaluate: runtime.evaluate,
    scope: rowScope(record),
    record,
    dark: theme.current.value.dark
  })]) : []));
  const chipOf = (record) => chips.value.get(record) ?? null;

  const groups = computed(() => {
    if (!props.node.groupBy) return [{ heading: null, rows: rows.value }];
    // An empty field shows as a dash; as a heading it is no value, so its rows go last under Other. A date's bands come
    // in their own order (headingOrder).
    return groupRows(rows.value, (record) => {
      const heading = shown(props.node.groupBy, record);
      return heading === "—" ? "" : heading;
    }, headingOrder(props.node.groupBy));
  });
  const rowKey = (record, index) => (record?.id === undefined || record?.id === null ? `place:${index}` : `row:${record.id}`);

  // While a tap's steps run, the control tapped is pending (v-pending): it takes no second press and never fades.
  const pending = reactive(new Set());
  const control = (record) => JSON.stringify(sentRow(record));
  const isPending = (record) => pending.has(control(record));
  const opens = computed(() => Array.isArray(props.node.onOpen) && props.node.onOpen.length > 0);
  async function run(place, record) {
    const key = control(record);
    if (pending.has(key)) return false;
    pending.add(key);
    try {
      return await runtime.run(`${props.path}/${place}`, { row: sentRow(record) });
    } finally {
      pending.delete(key);
    }
  }
  const tapItem = (record) => (opens.value ? run("onOpen", record) : undefined);

  const empty = computed(() => emptyOf(runtime, queryName.value, props.node.empty));

  return { runtime, queryName, rows, loading, list, hasMore, rowScope, sentRow, shown, said, pictureOf, pictureFailed, chipOf, initialOf, groups, rowKey, opens, isPending, run, tapItem, empty };
}
