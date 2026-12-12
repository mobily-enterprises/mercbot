/**
 * Whether a request Vite proxies to the API comes from Vite's own page: its Origin is Vite's own address. Vibe64's
 * Preview serves the page over HTTPS and hands Vite plain HTTP, so the page's Origin keeps https:// while Vite's
 * Host has no scheme of its own; either scheme counts, never another host or port.
 * @param {string | undefined} origin the request's Origin header
 * @param {string | undefined} host the Host header Vite received
 */
export function fromVitePage(origin, host) {
  return Boolean(host) && (origin === `http://${host}` || origin === `https://${host}`);
}

/**
 * The Vite plugin that hands the API what Vite's own page sends as from the API's own address. Mercbot's API takes
 * anything that changes something, and every websocket, only from Mercbot's own page (its Origin, packages/single-user's
 * gate). In development the page is Vite's, at Vite's address, so every proxied path (`server.proxy`, the packages'
 * Socket.IO included) gets the API's Origin on what it hands on, websockets too, when the request comes from Vite's page
 * (fromVitePage); anything else keeps its Origin. An entry's own `configure` still runs first.
 * @param {string} target the API's address, as the proxy entries name it
 */
export function ownPageThroughVite(target) {
  const apiOrigin = new URL(target).origin;
  const fromApiOrigin = (proxyRequest, request) => {
    if (fromVitePage(request.headers.origin, request.headers.host)) proxyRequest.setHeader("origin", apiOrigin);
  };
  return {
    name: "mercbot-own-page-through-vite",
    apply: "serve",
    enforce: "post",
    config(config) {
      for (const entry of Object.values(config.server?.proxy || {})) {
        const configure = entry.configure;
        entry.configure = (proxy, options) => {
          configure?.(proxy, options);
          proxy.on("proxyReq", fromApiOrigin);
          proxy.on("proxyReqWs", fromApiOrigin);
        };
      }
    }
  };
}
