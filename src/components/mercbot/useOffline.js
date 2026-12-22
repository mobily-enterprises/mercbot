import { onBeforeUnmount, onMounted, ref } from "vue";

/**
 * Offline, as the browser says (its online and offline events): true while the page has no connection. The shell shows
 * a small notice then; the chat's news and sends recover by themselves when it's back (useChatEvents, useChatActions).
 * @returns {import("vue").Ref<boolean>}
 */
export function useOffline() {
  const offline = ref(typeof navigator !== "undefined" && navigator.onLine === false);
  const followConnection = () => { offline.value = navigator.onLine === false; };
  onMounted(() => {
    window.addEventListener("online", followConnection);
    window.addEventListener("offline", followConnection);
    followConnection();
  });
  onBeforeUnmount(() => {
    window.removeEventListener("online", followConnection);
    window.removeEventListener("offline", followConnection);
  });
  return offline;
}
