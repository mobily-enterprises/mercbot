import assert from "node:assert/strict";
import net from "node:net";
import test from "node:test";
import { S3Error, createS3Bucket } from "../../packages/files/src/server/s3Bucket.js";

// A files bucket (D-91) that can't be reached fails its request as an S3Error saying so, with the connection's own code,
// so what reads or writes the home's files fails in words, never as a bare socket error. The bucket here is a stand-in
// of the test's own that takes each connection and drops it at once, on a port the system picked.
test("a files bucket that drops the connection fails the request, saying it couldn't be reached", async (context) => {
  const server = net.createServer((socket) => socket.destroy());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  const bucket = createS3Bucket({
    bucket: "mercbot", region: "us-east-1", endpoint: `http://127.0.0.1:${server.address().port}`, accessKeyId: "stand-in", secretAccessKey: "stand-in"
  });
  context.after(() => bucket.close());
  await assert.rejects(bucket.read("homes/3/shared/notes.txt"), (error) => {
    assert.ok(error instanceof S3Error, `an S3Error, not ${error?.name}`);
    assert.deepEqual({ message: error.message, code: error.code, status: error.status }, {
      message: "The files bucket couldn't be reached: socket hang up", code: "ECONNRESET", status: 0
    });
    return true;
  });
});
