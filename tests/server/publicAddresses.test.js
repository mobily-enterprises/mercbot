import assert from "node:assert/strict";
import os from "node:os";
import test from "node:test";
import { isPrivateAddress } from "../../packages/account/src/server/publicAddress.js";

// Mercbot's own requests to addresses that could be anywhere (apps' scripts, pages' files, a website's storage) and the
// bots' commands through the gateway (packages/files/src/server/gateway.js, D-126) refuse the same addresses: none of
// the private network, reserved or documentation ranges, nor this machine's own addresses.

test("the server's own requests refuse the reserved and documentation ranges the commands' gateway refuses", () => {
  for (const address of ["192.0.2.10", "198.51.100.7", "203.0.113.200", "240.0.0.1", "100::1", "2001:db8::1"]) {
    assert.equal(isPrivateAddress(address), true, address);
  }
  for (const address of ["8.8.8.8", "2606:4700:4700::1111"]) assert.equal(isPrivateAddress(address), false, address);
});

test("the server's own requests refuse this machine's own addresses, as the commands' gateway does", () => {
  const own = Object.values(os.networkInterfaces()).flat().map((entry) => entry?.address).filter(Boolean);
  assert.ok(own.length, "this machine has addresses");
  for (const address of own) assert.equal(isPrivateAddress(address.replace(/%.*$/u, "")), true, address);
});

test("the server's own requests refuse the NAT64 ranges, the well-known one and the one for local use", () => {
  for (const address of ["64:ff9b::a00:1", "64:ff9b:1::a00:1", "64:ff9b:1:ffff::1"]) {
    assert.equal(isPrivateAddress(address), true, address);
  }
});
