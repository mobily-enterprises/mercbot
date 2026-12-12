import { h } from "vue";

// vue-router's link as the router draws it, without a router: an anchor to its address (`to`, a string). A test
// registers it as the app's RouterLink, or answers it as vue-router's own in its stand-in of vue-router.
export const RouterLinkAnchor = {
  props: { to: { type: String, required: true } },
  setup: (props, { slots }) => () => h("a", { href: props.to }, slots.default?.())
};
