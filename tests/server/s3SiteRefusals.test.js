import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { createS3Site } from "../../packages/websites/src/server/s3Site.js";
import { startS3Bucket } from "../support/s3Bucket.mjs";

// What a person reads when a website's S3-compatible storage (D-84, s3Site.js) can't be used: storage out of reach, and
// a bucket in another region than the one entered. Against a stand-in bucket on this machine (tests/support/s3Bucket.mjs)
// and a port where nothing listens; websites.test.js has the store's other refusals.

const refusal = (error) => [error?.statusCode, error?.code, error?.message, error?.params];

/** A port on this machine where nothing listens: one the system gave, then let go. */
async function closedPort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("storage out of reach is said to be, naming it, with its endpoint to check", async () => {
  const port = await closedPort();
  const site = createS3Site({ endpoint: `http://127.0.0.1:${port}`, region: "us-east-1", bucket: "pages", prefix: "site", accessKeyId: "GKtest", secretAccessKey: "test-secret" });
  const failed = await site.check().then(() => null, (error) => error);
  assert.deepEqual(refusal(failed), [
    502, "websites_storage_unreachable", `Mercbot couldn't reach 127.0.0.1:${port}. Check the storage's endpoint.`, { service: `127.0.0.1:${port}` }
  ]);
});

test("a bucket in another region than the one entered is said to be, naming both", async (context) => {
  const s3 = await startS3Bucket(context, { bucket: "pages", region: "us-east-1" });
  const site = createS3Site({ endpoint: s3.endpoint, region: "eu-west-3", bucket: "pages", prefix: "site", accessKeyId: "GKtest", secretAccessKey: "test-secret" });
  const failed = await site.check().then(() => null, (error) => error);
  assert.deepEqual(refusal(failed), [
    502, "websites_storage_region_wrong", "The bucket pages isn't in the region eu-west-3. Enter the bucket's own region.", { bucket: "pages", region: "eu-west-3" }
  ]);
});
