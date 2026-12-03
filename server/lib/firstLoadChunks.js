// What every page loads before it shows anything is the client's entry and every module it imports as it loads (Rolldown
// tags them `$initial`). Left to itself, the build splits them into a chunk per set of pages that also use them, so the
// first load came in about 110 files, many under a kilobyte (a Vuetify component, one of Mercbot's small helpers).
// Every page loads all of them anyway, so they go in five files instead, each under the build's 500 kB warning: Vue
// and its router, Vuetify, the other libraries, JSKIT's packages, and Mercbot's own. A group takes the modules its own
// modules import too, so each group's chunk imports only the groups before it. Speed pass, followups-H.
const LIBRARY = (name) => new RegExp(`node_modules[\\\\/]${name}[\\\\/]`, "u");

/** Rolldown's `output.codeSplitting` for the client's build (vite.config.mjs). */
export const firstLoadChunks = {
  groups: [
    { name: "first-load-vue", tags: ["$initial"], test: LIBRARY("(?:@vue|vue|vue-router)"), priority: 5 },
    { name: "first-load-vuetify", tags: ["$initial"], test: LIBRARY("(?:vuetify|@vuetify)"), priority: 4 },
    { name: "first-load-libs", tags: ["$initial"], test: LIBRARY("(?!@jskit-ai[\\\\/])(?:@[^\\\\/]+[\\\\/])?[^\\\\/]+"), priority: 3 },
    { name: "first-load-jskit", tags: ["$initial"], test: LIBRARY("@jskit-ai[\\\\/][^\\\\/]+"), priority: 2 },
    { name: "first-load", tags: ["$initial"], priority: 1 }
  ]
};
