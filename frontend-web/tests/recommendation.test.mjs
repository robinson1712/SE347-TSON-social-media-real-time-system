import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { createRecommendationApi } from "../src/lib/recommendation-api.ts";
import { parseRecommendations } from "../src/lib/recommendation-contract.ts";

const result = {
  items: [{
    placeId: "cafe a", name: "Cà phê A", categoryId: "cafe", categoryName: "Cà phê",
    score: 0.62, reasons: ["2 bài đánh giá tích cực về yên tĩnh"], distanceMeters: null,
    rating: 4.6, reviewCount: 40, shortReason: "2 đánh giá tốt", evidenceQuote: "Rất yên tĩnh", tier: "strong",
    quote: "Ở đây rất yên tĩnh.", friendPraise: { names: ["Minh"], count: 1 },
    aspectChips: [{ key: "quiet-space", label: "Yên tĩnh", icon: "quiet" }],
    reviewPreview: [{ authorName: "Minh", rating: 5, text: "😊 Yên tĩnh", highlights: [
      { start: 2, end: 10, sentiment: "positive" },
    ] }],
  }],
  surprise: null,
  coldStart: false,
  profileConfidence: 0.4,
  modelVersion: "se214-81-v1",
};

test("validates recommendation evidence, null coordinates and official display ratings", () => {
  assert.deepEqual(parseRecommendations(result), result);
  assert.equal(parseRecommendations({ ...result, items: [{ ...result.items[0], distanceMeters: -1 }] }), null);
  assert.equal(parseRecommendations({ ...result, items: [{ ...result.items[0], rating: 6 }] }), null);
  assert.equal(parseRecommendations({ ...result, items: [{ ...result.items[0], reasons: [5] }] }), null);
  assert.equal(parseRecommendations({ ...result, items: [{ ...result.items[0], tier: "99%" }] }), null);
  const preview = result.items[0].reviewPreview[0];
  assert.equal(parseRecommendations({ ...result, items: [{ ...result.items[0], reviewPreview: [{ ...preview,
    highlights: [{ start: 2, end: 11, sentiment: "positive" }],
  }] }] }), null);
  assert.equal(parseRecommendations({ ...result, profileConfidence: 40 }), null);
});

test("the client reads the ranking, unsaves a place and sends card feedback", async () => {
  const calls = [];
  const client = createRecommendationApi({
    async request(path, options) {
      calls.push({ path, options });
      if (path === "/api/recommendations/saved") return [result.items[0]];
      if (path.startsWith("/api/recommendations?")) return result;
    },
  });
  assert.deepEqual(await client.getRecommendations({ locale: "vi", limit: 6 }), result);
  await client.logRecommendationEvents(result.modelVersion, [
    { placeId: "cafe a", type: "impression", position: 1 },
    { placeId: "cafe a", type: "click", position: 1 },
  ]);
  await client.removeSavedPlace("cafe a");
  assert.equal((await client.getSavedPlaces())[0].name, "Cà phê A");

  assert.equal(calls[0].path, "/api/recommendations?locale=vi&limit=6");
  assert.equal(calls[1].path, "/api/recommendations/events");
  assert.equal(calls[1].options.keepalive, true);
  assert.deepEqual(Object.keys(calls[1].options.body), ["modelVersion", "events"]);
  assert.deepEqual(calls.slice(2).map(({ path, options }) => [path, options.method]), [
    ["/api/recommendations/saved/cafe%20a", "DELETE"],
    ["/api/recommendations/saved", undefined],
  ]);
});

test("the feed keeps its suggestion strip and nothing links to the removed page", () => {
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  const feed = read("../src/components/feed.tsx");
  assert.match(feed, /<FeedForYouStrip \/>/);
  for (const path of ["../src/components/app-shell.tsx", "../src/components/feed-for-you-strip.tsx",
    "../src/components/screens.tsx"]) {
    assert.doesNotMatch(read(path), /["'`]\/?(?:for-you|taste)["'`]/);
  }
});

test("model metadata is optional and feedback preserves the original request id", async () => {
  const requestId = "3634aeb7-327d-41d7-9475-9bdc2ddc931a";
  const learnedModel = { samples: 250, trainedAt: "2026-11-20T10:00:00Z" };
  assert.deepEqual(parseRecommendations({ ...result, requestId, learnedModel }).learnedModel, learnedModel);
  assert.equal(parseRecommendations({ ...result, learnedModel: null }).learnedModel, null);
  assert.equal(parseRecommendations({ ...result, learnedModel: { ...learnedModel, trainedAt: "invalid" } }), null);
  const writes = [];
  const client = createRecommendationApi({
    async request(_path, options) { writes.push(options.body); },
  });
  const events = [{ placeId: "cafe a", type: "click", position: 1 }];
  await client.logRecommendationEvents(result.modelVersion, events, requestId);
  assert.deepEqual(writes, [{ requestId, modelVersion: result.modelVersion, events }]);
});
