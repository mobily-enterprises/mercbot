// The placements a copy built on Mercbot adds (src/placement.js), none here: each is an addPlacement entry. Such a copy
// replaces this file whole.
export default [];

// The sections such a copy adds to Your account, by the componentToken its placement (above, target
// "settings.sections", owner "account-settings", surface "account") names: each `() => import(...)` of a component
// drawn as Settings' sections are, which may emit `notify` (a short confirmation) and `failure` (what went wrong), said in
// the app's snackbar. Mercbot registers each (packages/main's client provider), and loads it with the page that shows it.
export const accountSections = {};
