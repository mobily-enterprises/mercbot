import { withContentSources } from "../server/lib/contentPolicy.js";
import { config as publicConfig } from "./public.js";

export const config = {};

// Links this copy makes point at its public address. What a first home is called is the homes package's
// (packages/homes/src/server/HomesFeature.js).
config.appPublicUrl = process.env.APP_PUBLIC_URL || "";
// Mercbot's own WebSocket upgrades, outside Socket.IO: the computer's screen (vncBridge.js) and its browser's DevTools
// (cdpBridge.js). JSKIT's realtime lets an upgrade to these wait for their listeners and refuses any other upgrade no
// listener takes at once, so no one holds a connection open with one request.
config.realtime = { ...config.realtime, upgradePaths: ["/api/computer-vnc", "/api/computer-cdp"] };

// In staging and production the browser runs only Mercbot's own scripts (JSKIT's policy, enforced rather than only
// reported): its built files and the page's one inline script, which sets the theme and the look before the splash
// paints, by its hash. Changing that script changes its hash: tests/server/productionStart.integration.test.js says
// the new one.
// A page a bot writes opens in its own sealed frame under its own policy (packages/files/src/server/pageHeaders.js).
// A copy built on Mercbot adds https origins to script-src and frame-src, and to connect-src, in config/extensions.js
// (`contentPolicy: { scriptAndFrameSources, connectSources }`, D-266); any other source stops the start, saying how to
// write one.
// Every answer also says which browser features Mercbot's pages may use: the camera and microphone (photos, dictation)
// on its own pages, and none of the unused ones; the clipboard and full screen keep the browser's own rule (same
// origin). Payment is left to the browser's rule too. X-Frame-Options repeats
// the CSP's frame-ancestors 'self' for browsers that don't read it (staging and production only, as the CSP is).
config.securityHeaders = withContentSources({
  permissionsPolicy: "camera=(self), microphone=(self), geolocation=(), usb=(), serial=(), hid=(), midi=(), display-capture=(), "
    + "accelerometer=(), gyroscope=(), magnetometer=()",
  frameOptions: "SAMEORIGIN",
  contentSecurityPolicy: {
    mode: "enforce",
    directives: {
      "script-src": ["'self'", "'wasm-unsafe-eval'", "'sha256-Ca6Fy0TPc3a7clfn1UiJEENeqGmJSkztgiFKZKGnfbM='"]
    }
  }
}, publicConfig.contentPolicy);
