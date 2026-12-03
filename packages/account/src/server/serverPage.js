// The look of the few pages the server writes itself, outside the app (the single-user gate's page, the page /open
// leaves from, a provider sign-in's result page): Mercbot's look outside the shell (docs/ui-style.md, sections 1, 2 and
// 10, and "Front page"), light or dark as the device is set. Such a page paints without the app's theme, so its colours
// are the theme's roles as literals, as index.html's splash and the offline page write them: the roles JSKIT's
// material-web makes from src/theme/index.js's seed, with no open bot, so `primary` is the seed's own
// (tests/server/serverPage.test.js checks them against the theme).

/** The roles a server page uses, light and dark, as the theme makes them from its seed. */
export const PAGE_ROLES = Object.freeze({
  light: Object.freeze({
    background: "#f9f9ff",
    "on-surface": "#191c20",
    "on-surface-variant": "#44474e",
    "outline-variant": "#c4c6d0",
    "surface-container-high": "#e7e8ee",
    "surface-container-highest": "#e2e2e9",
    "inverse-surface": "#2e3036",
    "inverse-on-surface": "#f0f0f7",
    primary: "#405f90",
    secondary: "#565f71",
    link: "#005db7"
  }),
  dark: Object.freeze({
    background: "#111318",
    "on-surface": "#e2e2e9",
    "on-surface-variant": "#c4c6d0",
    "outline-variant": "#44474e",
    "surface-container-high": "#282a2f",
    "surface-container-highest": "#33353a",
    "inverse-surface": "#e2e2e9",
    "inverse-on-surface": "#2e3036",
    primary: "#a9c7ff",
    secondary: "#bec7dc",
    link: "#a9c7ff"
  })
});

const declared = (roles) => Object.entries(roles).map(([role, value]) => `--${role}:${value}`).join(";");

/**
 * The page's base style: its roles, the system font on the type scale (14px/20px for its sentences), its words centred
 * on the background, links in the link blue, inline code as a small chip, and the focus ring.
 */
export const PAGE_STYLE = `:root{color-scheme:light dark;${declared(PAGE_ROLES.light)}}` +
  `@media (prefers-color-scheme:dark){:root{${declared(PAGE_ROLES.dark)}}}` +
  "body{box-sizing:border-box;min-height:100vh;margin:0;padding:24px 16px;display:flex;align-items:center;" +
  "justify-content:center;background:var(--background);color:var(--on-surface-variant);text-align:center;" +
  'font:14px/20px system-ui,-apple-system,"Segoe UI",Roboto,Ubuntu,Cantarell,"DejaVu Sans",sans-serif}' +
  "p{max-width:440px;margin:0}a{color:var(--link)}" +
  "code{padding:1px 6px;border-radius:8px;background:var(--surface-container-high);color:var(--on-surface);" +
  "font:13px/18px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}" +
  ":focus-visible{outline:2px solid var(--secondary);outline-offset:2px}";

/**
 * A whole page in that look: `head` goes after its title (a style of its own, say), `body` is its content.
 * @param {{ title: string, body: string, head?: string }} page title already escaped for HTML
 */
export function serverPage({ title, body, head = "" }) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<title>${title}</title><style>${PAGE_STYLE}</style>${head}</head><body>${body}</body></html>\n`;
}
