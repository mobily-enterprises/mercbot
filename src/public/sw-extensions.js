// What a copy built on Mercbot adds to Mercbot's service worker (sw.js, which loads this file after JSKIT's worker),
// nothing here. Such a copy replaces this file whole, as it does src/components/mercbot/extensions.js.
// - otherPages: the first path segments of the copy's own pages outside the app ("desk" for /desk and /desk/…), which
//   the worker leaves to the browser, as it does the API's (/api), public apps' (/a) and public pages' (/p): offline,
//   such a page is the browser's own error, never the app's offline page. Each is one segment, letters, digits and
//   hyphens; anything else stops the worker (D-133).
self.MERCBOT_WORKER_EXTENSIONS = { otherPages: [] };
