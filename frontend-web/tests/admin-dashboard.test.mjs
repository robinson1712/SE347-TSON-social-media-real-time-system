import assert from "node:assert/strict";
import { test } from "node:test";
import { label, lastDayOf, rangeQuery, rolesFromToken, rows } from "../src/lib/admin-dashboard.ts";

const VIETNAM = -420; // getTimezoneOffset() for UTC+7

test("PB-49 AC3: inclusive local days become a half-open UTC range", () => {
  const result = rangeQuery({ fromDate: "2026-11-01", toDate: "2026-11-30", categoryId: "" }, VIETNAM);
  assert.ok("query" in result);
  const params = new URLSearchParams(result.query);
  assert.equal(params.get("from"), "2026-10-31T17:00:00.000Z");
  assert.equal(params.get("to"), "2026-11-30T17:00:00.000Z");
  assert.equal(params.has("categoryId"), false);
});

test("PB-49 AC3: a single day and a category are both kept", () => {
  const result = rangeQuery({ fromDate: "2026-11-05", toDate: "2026-11-05", categoryId: "cafe" }, 0);
  assert.ok("query" in result);
  const params = new URLSearchParams(result.query);
  assert.equal(params.get("from"), "2026-11-05T00:00:00.000Z");
  assert.equal(params.get("to"), "2026-11-06T00:00:00.000Z");
  assert.equal(params.get("categoryId"), "cafe");
});

test("PB-49 AC4: no filters sends no parameters; reversed or malformed ranges are refused", () => {
  assert.deepEqual(rangeQuery({ fromDate: "", toDate: "", categoryId: "" }, 0), { query: "" });
  assert.ok("error" in rangeQuery({ fromDate: "2026-11-10", toDate: "2026-11-01", categoryId: "" }, 0));
  assert.ok("error" in rangeQuery({ fromDate: "10/11/2026", toDate: "", categoryId: "" }, 0));
});

test("PB-49: legacy report targets are hidden only while zero; unknown keys keep their name", () => {
  assert.deepEqual(rows({ POST: 2, REEL: 0, STORY: 1 }), [["POST", 2], ["STORY", 1]]);
  assert.deepEqual(rows(undefined), []);
  assert.equal(label("PERMANENTLY_CLOSED"), "Đóng vĩnh viễn");
  assert.equal(label("SOMETHING_NEW"), "SOMETHING_NEW");
});

test("PB-49 AC1: Admin navigation reads roles from the token and ignores malformed tokens", () => {
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  assert.deepEqual(rolesFromToken(`h.${encode({ sub: "u1", roles: ["USER", "ADMIN"] })}.s`), ["USER", "ADMIN"]);
  assert.deepEqual(rolesFromToken(`h.${encode({ sub: "u1" })}.s`), []);
  assert.deepEqual(rolesFromToken("not-a-jwt"), []);
  assert.deepEqual(rolesFromToken(undefined), []);
});

test("PB-49 AC3: the running-total note names the last day inside the half-open range", () => {
  assert.equal(lastDayOf("2026-12-01T00:00:00Z", "UTC"), "30/11/2026");
  assert.equal(lastDayOf("2026-11-30T17:00:00.000Z", "Asia/Ho_Chi_Minh"), "30/11/2026");
});
