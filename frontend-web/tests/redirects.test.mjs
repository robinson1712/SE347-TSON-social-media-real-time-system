import assert from "node:assert/strict";
import { test } from "node:test";
import config from "../next.config.ts";

test("removed pages redirect home without a permanent status", async () => {
  const redirects = await config.redirects();
  for (const source of ["/outings", "/outings/:path*",
    "/for-you", "/for-you/:path*", "/taste", "/taste/:path*"]) {
    assert.deepEqual(redirects.find(rule => rule.source === source), { source, destination: "/", permanent: false });
  }
});
