export const config = {};

// Links this copy makes point at its public address. What a first home is called is the homes package's
// (packages/homes/src/server/HomesFeature.js).
config.appPublicUrl = process.env.APP_PUBLIC_URL || "";

// In staging and production the browser runs only Mercbot's own scripts (JSKIT's policy, enforced rather than only
// reported): its built files and the page's one inline script, which sets the theme and the look before the splash
// paints, by its hash. Changing that script changes its hash: tests/server/productionStart.integration.test.js says
// the new one.
// A page a bot writes opens in its own sealed frame under its own policy (packages/files/src/server/pageHeaders.js).
config.securityHeaders = {
  contentSecurityPolicy: {
    mode: "enforce",
    directives: {
      "script-src": ["'self'", "'wasm-unsafe-eval'", "'sha256-Ca6Fy0TPc3a7clfn1UiJEENeqGmJSkztgiFKZKGnfbM='"]
    }
  }
};
