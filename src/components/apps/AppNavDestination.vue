<script setup>
// One destination of an app's navigation (D-168), as Material 3 draws it in a navigation bar and a navigation rail: its
// icon in an active indicator, a pill that grows in from its centre when it is the current one (`secondary-container`,
// its icon `on-secondary-container`, filled where the icon has a filled form), with its label under it, emphasised. The
// pill carries the state layer (hover 8%, focus and press 10%) and the focus ring. Its size is the navigation's
// (`--app-nav-indicator-width`). A link, so it opens in a new tab too; `aria-current="page"` names the current one.
defineProps({
  label: { type: String, required: true },
  icon: { type: String, required: true },
  activeIcon: { type: String, default: "" },
  to: { type: Object, required: true },
  current: { type: Boolean, default: false },
  replace: { type: Boolean, default: false }
});
</script>

<template>
  <RouterLink v-slot="{ href, navigate }" :to="to" :replace="replace" custom>
    <a
      :href="href"
      class="app-nav-destination"
      :class="{ 'app-nav-destination--active': current }"
      :aria-current="current ? 'page' : undefined"
      @click="navigate"
    >
      <span class="app-nav-destination__indicator">
        <v-icon :icon="current && activeIcon ? activeIcon : icon" size="24" aria-hidden="true" />
      </span>
      <span class="app-nav-destination__label">{{ label }}</span>
    </a>
  </RouterLink>
</template>

<style scoped>
.app-nav-destination {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  min-width: 48px;
  color: rgb(var(--v-theme-on-surface-variant));
  text-decoration: none;
  outline: none;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
}
.app-nav-destination__indicator {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--app-nav-indicator-width, 56px);
  height: 32px;
  border-radius: 16px;
  isolation: isolate;
}
/* The active indicator: drawn behind the icon, it grows in from its centre (Material 3's standard easing). */
.app-nav-destination__indicator::before,
.app-nav-destination__indicator::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
}
.app-nav-destination__indicator::before {
  background: rgb(var(--v-theme-secondary-container));
  opacity: 0;
  transform: scaleX(0.32);
  transition: transform 200ms cubic-bezier(0.2, 0, 0, 1), opacity 100ms linear;
}
/* The state layer, in the colour of what it covers. */
.app-nav-destination__indicator::after {
  background: currentColor;
  opacity: 0;
  transition: opacity 150ms linear;
}
.app-nav-destination:hover .app-nav-destination__indicator::after {
  opacity: 0.08;
}
.app-nav-destination:focus-visible .app-nav-destination__indicator::after,
.app-nav-destination:active .app-nav-destination__indicator::after {
  opacity: 0.1;
}
.app-nav-destination:focus-visible .app-nav-destination__indicator {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
.app-nav-destination--active {
  color: rgb(var(--v-theme-on-surface));
}
.app-nav-destination--active .app-nav-destination__indicator {
  color: rgb(var(--v-theme-on-secondary-container));
}
.app-nav-destination--active .app-nav-destination__indicator::before {
  opacity: 1;
  transform: scaleX(1);
}
.app-nav-destination__label {
  max-width: 100%;
  overflow: hidden;
  font-size: 12px;
  line-height: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app-nav-destination--active .app-nav-destination__label {
  font-weight: 600;
}
@media (prefers-reduced-motion: reduce) {
  .app-nav-destination__indicator::before,
  .app-nav-destination__indicator::after {
    transition: none;
  }
}
</style>
