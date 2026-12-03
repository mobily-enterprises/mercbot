import net from "node:net";
import WebSocket, { WebSocketServer } from "ws";

// The page's noVNC talks WebSocket; x11vnc talks VNC on a Unix socket (D-68). This relays one to the
// other, but only for a valid one-time ticket issued to someone who can open the chat (D-13). When another
// server runs the computer, the socket is relayed to that server, signed as servers sign their calls
// to each other, and that server uses up the ticket (D-15). Only the person in control drives the computer (D16): a
// watcher's screen (`viewOnly`) passes on only what showing it needs, and a driver's ends when control passes.
const PATH = "/api/computer-vnc";
// The protocol versions a watcher's screen may speak (RFB 3.3, 3.7, 3.8): each says whether the page then picks a
// security type, so what follows is read as the computer's screen reads it.
const VERSIONS = new Map([["RFB 003.003\n", 0], ["RFB 003.007\n", 1], ["RFB 003.008\n", 1]]);
const NO_SECURITY = 1;
// The page's messages that only show the screen, by type, each its length once its first `head` bytes are in (D16):
// SetPixelFormat, SetEncodings, FramebufferUpdateRequest, EnableContinuousUpdates and Fence. Anything else (a key,
// the pointer, the clipboard, or a message unknown here) ends a watcher's screen.
const SHOWING = new Map([
  [0, { head: 1, length: () => 20 }],
  [2, { head: 4, length: (bytes) => 4 + 4 * bytes.readUInt16BE(2) }],
  [3, { head: 1, length: () => 10 }],
  [150, { head: 1, length: () => 10 }],
  [248, { head: 9, length: (bytes) => 9 + bytes[8] }]
]);

/**
 * A watcher's page's bytes, as they come: `take(chunk)` answers what of them may reach the computer's screen, or null
 * once one of them may not, and the screen ends.
 */
function watching() {
  let held = Buffer.alloc(0);
  let security = null;
  let picked = false;
  let ready = false;
  /** The next whole part of `held` that may pass, its length; 0 for one not whole yet; -1 for one that may not. */
  function next() {
    if (!held.length) return 0;
    if (security === null) {
      if (held.length < 12) return 0;
      if (!VERSIONS.has(held.subarray(0, 12).toString("latin1"))) return -1;
      security = VERSIONS.get(held.subarray(0, 12).toString("latin1"));
      return 12;
    }
    if (security && !picked) {
      // The security type it picks (only None is offered), passed on alone: the screen answers it before ClientInit comes.
      if (held[0] !== NO_SECURITY) return -1;
      picked = true;
      return 1;
    }
    if (!ready) {
      // ClientInit.
      ready = true;
      return 1;
    }
    const message = SHOWING.get(held[0]);
    if (!message) return -1;
    if (held.length < message.head) return 0;
    const length = message.length(held);
    return held.length < length ? 0 : length;
  }
  return {
    take(chunk) {
      held = Buffer.concat([held, chunk]);
      const passed = [];
      for (let length = next(); length; length = next()) {
        if (length < 0) return null;
        passed.push(held.subarray(0, length));
        held = held.subarray(length);
      }
      return Buffer.concat(passed);
    }
  };
}

function relay(ws, other) {
  const close = () => {
    ws.close();
    other.close();
  };
  ws.on("message", (data) => {
    if (other.readyState === WebSocket.OPEN) other.send(data);
  });
  other.on("message", (data) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(data);
  });
  other.once("close", close);
  other.once("error", close);
  ws.once("close", () => other.close());
}

function toScreen(ws, target) {
  const vnc = net.connect(target.socketPath);
  target.opened();
  const close = () => {
    ws.close();
    vnc.destroy();
  };
  vnc.on("data", (data) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(data);
  });
  const watcher = target.viewOnly === false ? null : watching();
  ws.on("message", (data) => {
    if (vnc.destroyed || vnc.writableEnded) return;
    const passed = watcher ? watcher.take(Buffer.from(data)) : data;
    if (passed === null) {
      // What passed before still reaches the screen; nothing after it does.
      vnc.end();
      ws.close();
    } else if (passed.length) {
      vnc.write(passed);
    }
  });
  // A driver's screen ends when control passes to someone else, or the computer goes to sleep.
  const stopWatching = watcher ? () => {} : target.controlEnds(close);
  vnc.once("close", close);
  vnc.once("error", close);
  ws.once("close", () => {
    stopWatching();
    // A watcher's screen ended for what it sent has its passed bytes still on their way: they go, then it closes.
    if (!vnc.writableEnded) vnc.destroy();
    target.closed();
  });
}

export function attachVncBridge(httpServer, computers) {
  const wss = new WebSocketServer({ noServer: true, handleProtocols: (protocols) => (protocols.has("binary") ? "binary" : false) });

  httpServer.on("upgrade", async (request, socket, head) => {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname !== PATH) return;
    // Node takes the HTTP server's error listener off an upgrade's socket. A page that gives up while its ticket is
    // checked resets it: that ends this socket alone, never the server.
    socket.on("error", () => socket.destroy());
    const ticket = url.searchParams.get("ticket") || "";
    const target = await computers.findScreen(ticket).catch(() => null);
    if (!target) {
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    // Hold the page's frames until the other server's socket is open.
    const other = target.remote
      ? new WebSocket(`${target.remote.replace(/^http/u, "ws")}${PATH}?ticket=${encodeURIComponent(ticket)}`, ["binary"], { headers: target.headers })
      : null;
    if (other) {
      const opened = await new Promise((resolve) => {
        other.once("open", () => resolve(true));
        other.once("error", () => resolve(false));
      });
      if (!opened) {
        // The server running the screen is gone; the computer will wake again elsewhere.
        await target.gone();
        socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
        return;
      }
    }
    // A page gone meanwhile leaves nothing open behind it.
    if (socket.destroyed) {
      other?.close();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => (other ? relay(ws, other) : toScreen(ws, target)));
  });

  // Closing ends every open screen too, so its page reconnects (to another server, if this one is
  // going away).
  return () => {
    for (const client of wss.clients) client.terminate();
    wss.close();
  };
}
