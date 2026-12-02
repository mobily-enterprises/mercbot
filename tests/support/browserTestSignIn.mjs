import { loadKey } from "../../packages/single-user/src/server/key.js";

// The browser suite's `signIn` module (playwright.config.mjs, JSKIT's browserTestConfig()): each worker's Test Preview
// is opened once with its key, from the data folder the prepare module gave it (browserTestServers.mjs), as
// `mercbot open` and the Stack's Preview identity open a copy (D-81); every test of that worker starts from the cookies
// it set, as the copy's one person. A host's run (`jskit browser-test-server`) signs in with its own Preview identity.
export default async function signInTestPreview({ request, baseURL, env }) {
  const opened = await request.get(`/open?key=${loadKey(env)}`);
  if (opened.status() !== 200) throw new Error(`The Test Preview at ${baseURL} didn't open with its key (HTTP ${opened.status()}): ${await opened.text()}`);
}
