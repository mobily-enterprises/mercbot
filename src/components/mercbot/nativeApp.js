/**
 * Whether the page runs inside a native phone app (Capacitor), as http-web's serverUrl tells it; on the web and outside
 * a browser it does not. Its own module, with no imports, since every page's first load asks it (appInstall.js).
 */
export function runsInNativeApp() {
  // readable-check: allow method-probe - platform object: Capacitor's native bridge adds window.Capacitor only inside the app
  return typeof globalThis.Capacitor?.isNativePlatform === "function" && globalThis.Capacitor.isNativePlatform() === true;
}
