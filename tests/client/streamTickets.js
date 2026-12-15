import { configureHttpWebClient } from "@jskit-ai/http-web/client/lib/httpClient";

// A page's streams (JSKIT's openEventStream and openWebSocket) ask the server for a one-use sign-in ticket before each
// connection. The client tests have no server: the page's http-web client answers no ticket, without a request, and a
// stream opens without one, as a signed-out page's does (vite.config.mjs's test.setupFiles). Mercbot's own requests go
// through its own client (src/components/mercbot/httpClient.js), which this leaves as it is.
// It imports the client's own module, the one http-web's index re-exports, never the index: a setup file runs before
// each test file, and the index's screens and composables would load there, before the file's vi.mock calls, in every
// file, whether it tests them or not.
configureHttpWebClient({ request: async () => ({}) });
