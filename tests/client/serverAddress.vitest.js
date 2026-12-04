import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";

// A picture's, a sound's or a download's address for a server path (serverAddress.js): the path itself on the web, and
// inside a phone app a signed link (http-web's signedUrl, a stand-in here), "" until it comes, asked again before its
// 5 minutes end.
const signing = vi.hoisted(() => ({ asked: [] }));
vi.mock("@jskit-ai/http-web/client", async (importOriginal) => ({
  ...(await importOriginal()),
  signedUrl: async (path) => {
    signing.asked.push(path);
    return `https://server.example/api/session/link/${signing.asked.length}`;
  }
}));

const PATH = "/api/w/rossi/files/content?path=%2Ffiles%2Fbot%2Fcat.png";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
  signing.asked = [];
});

const inPhoneApp = () => vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
const settled = async () => {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  await nextTick();
};

describe("a server path's address", () => {
  it("is the path itself on the web, with no link asked for", async () => {
    const { serverAddress } = await import("../../src/components/mercbot/serverAddress.js");
    expect(serverAddress(PATH)).toBe(PATH);
    expect(serverAddress("")).toBe("");
    expect(signing.asked).toEqual([]);
  });

  it("is a signed link inside a phone app, asked for once however many screens read it", async () => {
    inPhoneApp();
    const { serverAddress } = await import("../../src/components/mercbot/serverAddress.js");
    expect(serverAddress(PATH)).toBe("");
    expect(serverAddress(PATH)).toBe("");
    await settled();
    expect(serverAddress(PATH)).toBe("https://server.example/api/session/link/1");
    expect(signing.asked).toEqual([PATH]);
  });

  it("is asked for again 4 minutes after it came, before the link's 5 minutes end", async () => {
    vi.useFakeTimers();
    inPhoneApp();
    const { serverAddress } = await import("../../src/components/mercbot/serverAddress.js");
    serverAddress(PATH);
    await settled();
    vi.advanceTimersByTime(4 * 60 * 1000);
    expect(serverAddress(PATH)).toBe("");
    await settled();
    expect(serverAddress(PATH)).toBe("https://server.example/api/session/link/2");
    expect(signing.asked).toEqual([PATH, PATH]);
  });
});
