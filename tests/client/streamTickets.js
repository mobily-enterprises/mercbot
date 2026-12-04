import { configureHttpWebClient } from "@jskit-ai/http-web/client";

// A page's streams (JSKIT's openEventStream and openWebSocket) ask the server for a one-use sign-in ticket before each
// connection. The client tests have no server: the page's http-web client answers no ticket, without a request, and a
// stream opens without one, as a signed-out page's does (vite.config.mjs's test.setupFiles). Mercbot's own requests go
// through its own client (src/components/mercbot/httpClient.js), which this leaves as it is.
configureHttpWebClient({ request: async () => ({}) });
