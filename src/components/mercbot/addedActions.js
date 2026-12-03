// The items a copy built on Mercbot adds to one of Mercbot's menus (extensions.js messageActions, pageActions, D-226),
// as that menu's items: each action whose `shows` answers true for what the menu is about (or that has no `shows`),
// choosing it running the action's `run` with the same.

/**
 * @param {Array<{ title: string, icon?: string, shows?: (subject: object, context: object) => boolean, run: (subject: object, context: object) => void }>} actions
 * @param {object} subject what the menu is about: a message, a page
 * @param {object} [context] what else the action needs to know, such as the chat
 * @returns {Array<{ title: string, icon?: string, run: () => void }>}
 */
export function addedItems(actions, subject, context = {}) {
  return actions
    .filter((action) => !action.shows || action.shows(subject, context) === true)
    .map((action) => ({ title: action.title, icon: action.icon, run: () => action.run(subject, context) }));
}
