import { createRenderer, h, provide, ssrContextKey } from "vue";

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

// The app installs `plugins` (a page's Vuetify) as main.js installs them. `instance` is the mounted component's own, for
// what it drew (its subTree).

/**
 * @param {object} component
 * @param {Record<string, unknown>} [props]
 * @param {object[]} [plugins]
 */
export function bareMount(component, props = {}, plugins = []) {
  const app = createApp(component, props);
  app.config.warnHandler = () => {};
  app.provide(ssrContextKey, {});
  for (const plugin of plugins) app.use(plugin);
  app.mount({ tag: "root" });
  return { setup: app._instance.setupState, instance: app._instance, unmount: () => app.unmount() };
}

/**
 * `component` mounted as bareMount mounts one, inside a parent that draws it with `props()` each time, so props the test
 * changes (a reactive object read there) reach it as a page's would, and provides it `provided` (key: value) as a page
 * would. `state()` is the component's own functions and refs.
 * @param {object} component
 * @param {() => Record<string, unknown>} props
 * @param {Record<string, unknown>} [provided]
 * @param {object[]} [plugins]
 */
export function bareMountChild(component, props, provided = {}, plugins = []) {
  let instance = null;
  const mounted = bareMount({
    setup() {
      for (const [key, value] of Object.entries(provided)) provide(key, value);
      return () => h(component, { ...props(), ref: (found) => { if (found) instance = found.$; } });
    }
  }, {}, plugins);
  return { state: () => instance.setupState, unmount: mounted.unmount };
}
