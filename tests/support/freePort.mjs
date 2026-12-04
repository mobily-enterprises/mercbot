// A loopback port nothing listens on: the system picks one free, and it is let go at once, for a server a test starts
// to listen on next. No node:test here, so a browser spec can import it as well as a node test.
import net from "node:net";

/** A free port on 127.0.0.1. */
export const freePort = () => new Promise((resolve, reject) => {
  const probe = net.createServer().once("error", reject).listen(0, "127.0.0.1", () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});
