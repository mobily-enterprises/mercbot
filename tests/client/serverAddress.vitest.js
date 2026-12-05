import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";

// A picture's, a sound's or a download's address for a server path (serverAddress.js): the path itself on the web, and
// inside a phone app a signed link (http-web's signedUrls since JSKIT 0.2.171, a stand-in here, one request per 100
// paths as the real one sends), "" until it comes, asked again before its 5 minutes end.
const signing = vi.hoisted(() => ({ asked: [], requests: 0 }));
vi.mock("@jskit-ai/http-web/client", async (importOriginal) => ({
  ...(await importOriginal()),
  signedUrls: async (paths) => {
    signing.requests += Math.ceil(paths.length / 100);
    return new Map(paths.map((path) => {
      signing.asked.push(path);
      return [path, `https://server.example/api/session/link/${signing.asked.length}`];
    }));
  }
}));

const PATH = "/api/w/rossi/files/content?path=%2Ffiles%2Fbot%2Fcat.png";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
  signing.asked = [];
  signing.requests = 0;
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

  // A screen of many pictures asks for their links together, a request per 100 (JSKIT's POST /api/session/links), so
  // more than the route's 60 a minute never leaves pictures blank.
  it("is asked for with the other paths read in the same moment: 3 pictures in one request, 120 in two", async () => {
    inPhoneApp();
    const { serverAddress } = await import("../../src/components/mercbot/serverAddress.js");
    const paths = (count, from = 0) => Array.from({ length: count }, (_, index) => `${PATH}&n=${from + index}`);
    for (const path of paths(3)) serverAddress(path);
    await settled();
    expect(signing.requests).toBe(1);
    for (const path of paths(120, 3)) serverAddress(path);
    await settled();
    expect(signing.requests).toBe(3);
    expect(serverAddress(`${PATH}&n=122`)).toBe("https://server.example/api/session/link/123");
  });

  // A picture on show keeps its address while the next link is on its way, so it never goes blank and loads again.
  it("is asked for again 4 minutes after it came, the link it has kept until the next one comes", async () => {
    vi.useFakeTimers();
    inPhoneApp();
    const { serverAddress } = await import("../../src/components/mercbot/serverAddress.js");
    serverAddress(PATH);
    await settled();
    vi.advanceTimersByTime(4 * 60 * 1000 - 1);
    expect(serverAddress(PATH)).toBe("https://server.example/api/session/link/1");
    await settled();
    expect(signing.asked, "not asked again before its 4 minutes").toEqual([PATH]);
    vi.advanceTimersByTime(1);
    expect(serverAddress(PATH)).toBe("https://server.example/api/session/link/1");
    expect(serverAddress(PATH)).toBe("https://server.example/api/session/link/1");
    await settled();
    expect(serverAddress(PATH)).toBe("https://server.example/api/session/link/2");
    expect(signing.asked).toEqual([PATH, PATH]);
  });

  // A path no screen reads again isn't asked for again, and its link goes once its 5 minutes end, so the page keeps no
  // links it no longer shows; read after that, it's asked for anew, "" until it comes, as a dead link shows nothing.
  it("is dropped once its 5 minutes end when nothing read it again, and asked for anew when read after", async () => {
    vi.useFakeTimers();
    inPhoneApp();
    const { serverAddress } = await import("../../src/components/mercbot/serverAddress.js");
    serverAddress(PATH);
    await settled();
    vi.advanceTimersByTime(5 * 60 * 1000);
    expect(signing.asked).toEqual([PATH]);
    expect(serverAddress(PATH)).toBe("");
    await settled();
    expect(serverAddress(PATH)).toBe("https://server.example/api/session/link/2");
    expect(signing.asked).toEqual([PATH, PATH]);
  });
});
