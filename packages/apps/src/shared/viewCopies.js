// A view copied into an app (D-55): the app's own read-only screen of the view as it is now.

/** Whether any part of `value` is a view's copy (`"copy": true`): only then is a definition copied to fill them in. */
function copiesIn(value) {
  if (Array.isArray(value)) return value.some(copiesIn);
  if (!value || typeof value !== "object") return false;
  return (value.type === "view" && value.copy === true) || Object.values(value).some(copiesIn);
}

/**
 * A definition with each `copy` part turned into this app's own read-only screen of that view's
 * current version (D-55), remembering where it came from. A part whose view is unknown stays as it
 * is, for the save check to refuse. `views` carry their `body` (by names) and `number`.
 */
export function withCopies(definition, views) {
  if (!definition?.screens || !copiesIn(definition.screens)) return definition;
  const out = structuredClone(definition);
  const walk = (value) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    if (value.type === "view" && value.copy === true) {
      const view = views.find((entry) => entry.key === value.view);
      if (!view) return;
      const screen = `view-${view.key}`;
      out.screens[screen] ??= { ...view.body, copiedFrom: { view: view.key, version: view.number } };
      delete value.view;
      delete value.copy;
      value.screen = screen;
      return;
    }
    Object.values(value).forEach(walk);
  };
  walk(Object.values(out.screens));
  return out;
}
