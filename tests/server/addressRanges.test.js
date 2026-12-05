import assert from "node:assert/strict";
import test from "node:test";
import { isPrivateAddress } from "../../packages/account/src/server/publicAddress.js";
import { __testables } from "../../packages/files/src/server/gateway.js";

// The server's own requests (publicAddress.js) and the bots' commands' gateway (gateway.js) refuse the same addresses
// (D-126): here the IPv6 forms that carry an IPv4 address inside them, IPv4-compatible (::/96, deprecated) and 6to4
// (2002::/16), which could lead to an address inside the network; public addresses of either kind still pass.
const { blocked } = __testables;
const CARRYING_IPV4 = ["::7f00:1", "::a00:1", "::a9fe:a9fe", "::808:808", "2002:7f00:1::", "2002:a00:1::1", "2002:808:808::1"];
const PUBLIC = ["8.8.8.8", "104.20.23.154", "2606:4700:4700::1111", "2a00:1450:4001::200e", "::ffff:104.20.23.154"];

test("an IPv6 address that carries an IPv4 one (IPv4-compatible or 6to4) is refused by the server's requests and the gateway alike", () => {
  for (const address of CARRYING_IPV4) {
    assert.equal(isPrivateAddress(address), true, `server: ${address}`);
    assert.equal(blocked(address), true, `gateway: ${address}`);
  }
});

test("public IPv4 and IPv6 addresses still pass both", () => {
  for (const address of PUBLIC) {
    assert.equal(isPrivateAddress(address), false, `server: ${address}`);
    assert.equal(blocked(address), false, `gateway: ${address}`);
  }
});
