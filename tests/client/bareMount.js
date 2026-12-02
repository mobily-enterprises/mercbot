import { createRenderer, ssrContextKey } from "vue";

// A component mounted and unmounted with its whole life (onMounted, watchers, onBeforeUnmount), as the browser would,
// but rendered into plain objects: the client tests have no DOM. Its own functions and refs are `setup`. The tests
// compile components for the server, whose setup notes itself in the render's context, so the app provides one.
const { createApp } = createRenderer({
  createElement: (tag) => ({ tag }),
  createText: (text) => ({ text }),
  createComment: (text) => ({ text }),
  setText() {},
  setElementText() {},
  insert() {},
  remove() {},
  parentNode: () => null,
  nextSibling: () => null,
  patchProp() {}
});

/**
 * @param {object} component
 * @param {Record<string, unknown>} [props]
 */
export function bareMount(component, props = {}) {
  const app = createApp(component, props);
  app.config.warnHandler = () => {};
  app.provide(ssrContextKey, {});
  app.mount({ tag: "root" });
  return { setup: app._instance.setupState, unmount: () => app.unmount() };
}
