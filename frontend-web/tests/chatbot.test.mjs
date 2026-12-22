import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";
import { ApiClient } from "../src/lib/api-client.ts";
import { chatbotError, parseChatbotStream, streamChatbot } from "../src/lib/chatbot-api.ts";
import * as contract from "../src/lib/chatbot-contract.ts";
import { translate } from "../src/lib/i18n.ts";

const place = {
  placeId: "cafe-a", name: "Cà phê A", link: "/places/cafe-a", rating: 4.5, reviewCount: 12,
  categoryId: "cafe", address: null, area: { id: "thu-duc", name: "Thủ Đức" }, priceLevel: null,
  attributes: [{ attributeId: "quiet", name: "Yên tĩnh", averageScore: 4.7 }],
};
const usage = { promptTokens: 3, completionTokens: 5, totalTokens: 8 };
const encoder = new TextEncoder();
const { mergePlaces, parseChatbotEvent } = contract;

function stream(chunks) {
  return new ReadableStream({ start(controller) {
    chunks.forEach(chunk => controller.enqueue(chunk));
    controller.close();
  } });
}

test("SSE preserves split lines and UTF-8 and consumes several events in one chunk", async () => {
  const bytes = encoder.encode(
    ': keepalive\r\nevent: status\r\ndata: {"message":"Đang tìm quán..."}\r\n\r\n' +
    'event: delta\rdata: {"text":\rdata: " Mây "}\r\r' +
    'event: unknown\ndata: {}\n\nevent: delta\ndata: {"text":1}\n\n' +
    `event: done\ndata: ${JSON.stringify({ usage })}\n\n`,
  );
  const events = [];
  const split = 70;
  for await (const event of parseChatbotStream(stream([
    ...Array.from(bytes.slice(0, split), byte => Uint8Array.of(byte)), bytes.slice(split),
  ]))) events.push(event);
  assert.deepEqual(events, [
    { type: "status", message: "Đang tìm quán..." }, { type: "delta", text: " Mây " }, { type: "done", usage },
  ]);
});

test("event validation checks nested facts and projects the fields the UI uses", () => {
  assert.deepEqual(parseChatbotEvent("places", { places: [{ ...place, ignored: true }] }), { type: "places", places: [place] });
  assert.deepEqual(parseChatbotEvent("comparison", { places: [{ ...place, rating: null }] })?.places[0].rating, null);
  assert.deepEqual(parseChatbotEvent("error", { code: "FUTURE_ERROR" }), { type: "error", code: "FUTURE_ERROR" });
  for (const invalid of [
    { ...place, link: "https://example.test/cafe-a" }, { ...place, link: "/places/another" },
    { ...place, rating: 6 }, { ...place, reviewCount: 1.5 }, { ...place, area: "Thủ Đức" },
    { ...place, attributes: [{ ...place.attributes[0], averageScore: "4.7" }] },
  ]) assert.equal(parseChatbotEvent("places", { places: [invalid] }), null);
  assert.equal(parseChatbotEvent("done", { usage: { ...usage, totalTokens: -1 } }), null);
});

test("later place events update an existing place without moving it", () => {
  const other = { ...place, placeId: "cafe-b", link: "/places/cafe-b" };
  const update = { ...place, reviewCount: 14 };
  assert.deepEqual(mergePlaces([place, other], [update]), [update, other]);
  assert.deepEqual(mergePlaces([], [place, update, other]), [update, other]);
});

test("answer Markdown renders safe elements and only links to individual places", () => {
  const source = readFileSync(new URL("../src/components/assistant/answer-markdown.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const exports = {};
  const imports = {
    "next/link": props => createElement("a", props),
    "react/jsx-runtime": jsxRuntime,
    "@/lib/chatbot-contract": contract,
    "./assistant.module.css": {},
  };
  runInNewContext(outputText, { exports, require: name => imports[name] });
  const text = "[x](http://evil) [x](/places/abc) [up](/places/%2e%2e) <script>alert(1)</script>\n\n" +
    "- **Cà phê**\n  - Yên tĩnh\n- [Góc Sách](/places/abc?next=evil)";
  const markup = renderToStaticMarkup(createElement(exports.AnswerMarkdown, { text }));
  assert.match(markup, /<p>x <a href="\/places\/abc">x<\/a> up &lt;script&gt;alert\(1\)&lt;\/script&gt;<\/p>/);
  assert.match(markup, /<ul><li><strong>Cà phê<\/strong><ul><li>Yên tĩnh<\/li><\/ul><\/li><li>Góc Sách<\/li><\/ul>/);
  assert.equal((markup.match(/<a /g) || []).length, 1);

  const escapedPlace = String.raw`[Cà Phê \[Góc\] (Nhỏ) QA](/places/q223-cafe-1)`;
  const placeMarkup = renderToStaticMarkup(createElement(exports.AnswerMarkdown, { text: escapedPlace }));
  assert.match(placeMarkup, /<p><a href="\/places\/q223-cafe-1">Cà Phê \[Góc\] \(Nhỏ\) QA<\/a><\/p>/);

  const rich = [
    "## Gợi ý *Quận 1*",
    "1. [Góc Sân](/places/p1) — `4.8/5`",
    "2. Thứ tự hai",
    "",
    "| Quán | Điểm |",
    "| --- | --- |",
    "| Góc Sân | 4.8 |",
    "",
    "```",
    "<img src=x onerror=alert(1)>",
    "```",
  ].join("\n");
  const richHtml = renderToStaticMarkup(createElement(exports.AnswerMarkdown, { text: rich }));
  assert.match(richHtml, /<h3>Gợi ý <em>Quận 1<\/em><\/h3>/);
  assert.match(richHtml, /<ol><li><a href="\/places\/p1">Góc Sân<\/a> — <code>4\.8\/5<\/code><\/li><li>Thứ tự hai<\/li><\/ol>/);
  assert.match(richHtml, /<table><thead><tr><th scope="col">Quán<\/th><th scope="col">Điểm<\/th><\/tr><\/thead><tbody><tr><td>Góc Sân<\/td><td>4\.8<\/td><\/tr><\/tbody><\/table>/);
  assert.match(richHtml, /<pre><code>&lt;img src=x onerror=alert\(1\)&gt;<\/code><\/pre>/);

  const nestedOrdered = [
    "1. [Góc Sân](/places/p1)",
    "   - Địa chỉ: Quận 1",
    "   - Yên tĩnh",
    "2. Thứ tự hai",
  ].join("\n");
  const nestedHtml = renderToStaticMarkup(createElement(exports.AnswerMarkdown, { text: nestedOrdered }));
  assert.equal((nestedHtml.match(/<ol>/g) || []).length, 1, "nested bullets keep one continuous ordered list");
  assert.match(
    nestedHtml,
    /<ol><li><a href="\/places\/p1">Góc Sân<\/a><ul><li>Địa chỉ: Quận 1<\/li><li>Yên tĩnh<\/li><\/ul><\/li><li>Thứ tự hai<\/li><\/ol>/,
  );
});

test("chatbot errors use localized public copy and a transient retry policy", () => {
  for (const [status, code, viCopy, enCopy, retryable] of [
    [200, "AI_NOT_CONFIGURED", "Trợ lý AI chưa được cấu hình.", "The AI assistant hasn’t been configured.", false],
    [200, "QUOTA_EXCEEDED", "Bạn đã dùng hết lượt trợ lý AI hôm nay.", "You’ve reached today’s AI assistant limit.", false],
    [429, undefined, "Bạn gửi hơi nhanh, thử lại sau vài giây.", "You’re sending messages too quickly. Try again in a few seconds.", true],
    [200, "AI_PROVIDER_ERROR", "Dịch vụ AI tạm gặp sự cố. Bạn thử lại sau vài giây nhé.", "The AI provider ran into a temporary issue. Please try again shortly.", true],
    [200, "AI_TIMEOUT", "Trợ lý AI phản hồi quá lâu. Bạn thử lại hoặc rút gọn câu hỏi nhé.", "The AI assistant took too long to respond. Please try again or shorten your question.", true],
    [504, undefined, "Trợ lý AI phản hồi quá lâu. Bạn thử lại hoặc rút gọn câu hỏi nhé.", "The AI assistant took too long to respond. Please try again or shorten your question.", true],
    [200, "SERVICE_UNAVAILABLE", "Hệ thống tạm thời gián đoạn. Bạn thử lại sau vài giây nhé.", "The service is temporarily unavailable. Please try again shortly.", true],
    [200, "AI_UNAVAILABLE", "Trợ lý AI đang bận, thử lại sau.", "The AI assistant is busy. Try again later.", true],
    [undefined, undefined, "Trợ lý AI đang bận, thử lại sau.", "The AI assistant is busy. Try again later.", true],
  ]) {
    const error = chatbotError(status, code);
    assert.equal(translate("vi", error.key), viCopy);
    assert.equal(translate("en", error.key), enCopy);
    assert.equal(error.retryable, retryable);
  }
});

test("streamChatbot delivers places before throwing a mid-stream error code", async t => {
  const client = new ApiClient({ baseUrl: "http://gateway.test" });
  client.setSession({ accountId: "u", email: "u@example.test", accessToken: "tok", refreshToken: "ref" });
  const sse =
    `event: places\ndata: ${JSON.stringify({ places: [place] })}\n\n` +
    `event: error\ndata: ${JSON.stringify({ code: "AI_PROVIDER_ERROR" })}\n\n`;
  t.mock.method(globalThis, "fetch", async () => new Response(sse, { headers: { "Content-Type": "text/event-stream" } }));
  const events = [];
  await assert.rejects(
    () => streamChatbot({ message: "Tìm quán yên tĩnh", history: [] }, event => events.push(event), new AbortController().signal, client),
    err => err && err.code === "AI_PROVIDER_ERROR",
  );
  assert.deepEqual(events, [{ type: "places", places: [place] }]);
});

test("MessageList preserves already-received place cards when a turn fails", () => {
  const source = readFileSync(new URL("../src/components/assistant/message-list.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const exports = {};
  const imports = {
    "lucide-react": { MessageSquareText: () => null },
    "react": { useEffect: () => {}, useRef: initial => ({ current: initial }) },
    "react/jsx-runtime": jsxRuntime,
    "@/lib/chatbot-api": { chatbotError },
    "./answer-markdown": { AnswerMarkdown: ({ text }) => createElement("p", null, text) },
    "./comparison-table": { ComparisonTable: () => null },
    "./place-chips": {
      PlaceChips: ({ places }) => createElement(
        "ul",
        { "data-testid": "place-chips" },
        places.map(item => createElement("li", { key: item.placeId }, item.name)),
      ),
    },
    "./assistant.module.css": {},
  };
  runInNewContext(outputText, { exports, require: name => imports[name] });
  const markup = renderToStaticMarkup(createElement(exports.MessageList, {
    turns: [{
      id: "turn-1",
      question: "Tìm quán yên tĩnh",
      text: "",
      status: "",
      places: [place],
      comparison: [],
      phase: "failed",
      failure: { status: 200, code: "AI_PROVIDER_ERROR" },
    }],
    locale: "vi",
    t: (key, values) => translate("vi", key, values),
    onRetry: () => {},
  }));
  assert.match(markup, /Cà phê A/);
  assert.match(markup, /Dịch vụ AI tạm gặp sự cố/);
  assert.match(markup, /Thử lại/);
});

test("chatbot retries one 401 through the shared session refresh flow", async t => {
  const client = new ApiClient({ baseUrl: "http://gateway.test" });
  client.setSession({ accountId: "u", email: "u@example.test", accessToken: "expired", refreshToken: "refresh" });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push([url, new Headers(options.headers).get("Authorization"), JSON.parse(options.body)]);
    if (url.endsWith("/refresh")) return Response.json({ success: true, data: { accessToken: "renewed" } });
    if (calls.length === 1) return new Response(null, { status: 401 });
    return new Response(`event: done\ndata: ${JSON.stringify({ usage })}\n\n`, { headers: { "Content-Type": "text/event-stream" } });
  });
  const body = { message: "Có quán nào yên tĩnh?", history: [{ role: "user", text: "Xin chào" }] };
  const events = [];
  await streamChatbot(body, event => events.push(event), new AbortController().signal, client);
  assert.deepEqual(calls, [
    ["http://gateway.test/api/chatbot/messages", "Bearer expired", body],
    ["http://gateway.test/api/auth/refresh", null, { refreshToken: "refresh" }],
    ["http://gateway.test/api/chatbot/messages", "Bearer renewed", body],
  ]);
  assert.deepEqual(events, [{ type: "done", usage }]);
});

test("the assistant route stays intact with translations and global shell navigation", () => {
  const shell = readFileSync(new URL("../src/components/app-shell.tsx", import.meta.url), "utf8");
  const route = readFileSync(new URL("../src/app/assistant/page.tsx", import.meta.url), "utf8");
  assert.match(shell, /\["assistant",\s*"nav\.assistant"/);
  assert.match(route, /title: "Trợ lý AI · VibeSocial"/);
  assert.equal(translate("vi", "nav.assistant"), "Trợ lý AI");
  assert.equal(translate("en", "nav.assistant"), "AI Assistant");
});

test("near-me turns send location only in the POST body and report why a fix failed", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = new ApiClient({ baseUrl: "http://gateway.test" });
  client.setSession({ accountId: "u", email: "u@example.test", accessToken: "tok", refreshToken: "ref" });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return new Response(`event: done\ndata: ${JSON.stringify({ usage })}\n\n`, { headers: { "Content-Type": "text/event-stream" } });
  });
  const fixes = [];
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition: (success, fail, options) => fixes.push({ success, fail, options }) },
  });
  t.after(() => { delete navigator.geolocation; });
  const history = [{ role: "user", text: "Xin chào" }];
  const issues = [];
  const onEvent = event => { if (event.type === "location_failed") issues.push(event.issue); };
  const send = (message, signal = new AbortController().signal) => streamChatbot({ message, history }, onEvent, signal, client);
  for (const message of ["Tìm quán gần Thủ Đức", "Gần đây mình bận, gợi ý quán yên tĩnh", "dạo gần đây mình bận", "Tìm quán yên tĩnh",
    "Vị trí của quán", "Địa chỉ quán", "Đọc review của mình"]) {
    await send(message);
    assert.deepEqual(calls.at(-1).body, { message, history });
  }
  assert.equal(fixes.length, 0);

  const location = { latitude: 10.123456789, longitude: 106.123456789 };
  for (const message of [
    "lấy vị trí của mình", "quán gần mình", "quán gần đây", "near me",
    "lấy các quán có vị trí gần tôi", "tim quan gan toi", "quán nào gần đây?", "quán gần đây đang mở cửa", "Quanh đây có quán gì?",
    "quán gần chỗ mình", "Find a cafe near me", "What's nearby?",
    "lấy vị trí hiện tại của mình, tìm 1 vài trung tâm mua sắm", "vi tri cua toi", "vị trí của mình",
    "chỗ mình đang đứng", "quanh minh", "use my location", "current location", "around me",
  ]) {
    const count = fixes.length;
    const request = send(message);
    assert.equal(fixes.length, count + 1, message);
    const fix = fixes.at(-1);
    assert.deepEqual(fix.options, { timeout: 15_000, maximumAge: 0, enableHighAccuracy: true });
    fix.success({ coords: location });
    await request;
    assert.deepEqual(calls.at(-1), { url: "http://gateway.test/api/chatbot/messages", body: { message, history, location } });
  }

  const denied = send("Quán quanh đây");
  fixes.at(-1).fail({ code: 1 });
  await denied;
  assert.deepEqual(calls.at(-1).body, { message: "Quán quanh đây", history, locationDenied: true });
  assert.deepEqual(issues.splice(0), ["denied"]);
  for (const code of [2, 3]) {
    const unavailable = send("Quán quanh đây");
    fixes.at(-1).fail({ code });
    await unavailable;
    assert.deepEqual(issues.splice(0), ["timeout"]);
  }

  const timedOut = send("Coffee nearby");
  t.mock.timers.tick(30_000);
  await timedOut;
  assert.deepEqual(calls.at(-1).body, { message: "Coffee nearby", history, locationDenied: true });
  assert.deepEqual(issues.splice(0), ["timeout"]);

  const controller = new AbortController();
  const count = calls.length;
  const cancelled = send("Coffee nearby", controller.signal);
  controller.abort();
  fixes.at(-1).success({ coords: location });
  await assert.rejects(cancelled, { name: "AbortError" });
  assert.equal(calls.length, count);

  delete navigator.geolocation;
  await send("Quán gần tôi");
  assert.deepEqual(calls.at(-1).body, { message: "Quán gần tôi", history, locationDenied: true });
  assert.deepEqual(issues.splice(0), ["unsupported"]);
});

test("two near-me turns request two fresh positions", async t => {
  const client = new ApiClient({ baseUrl: "http://gateway.test" });
  client.setSession({ accountId: "u", email: "u@example.test", accessToken: "tok", refreshToken: "ref" });
  t.mock.method(globalThis, "fetch", async () =>
    new Response(`event: done\ndata: ${JSON.stringify({ usage })}\n\n`, { headers: { "Content-Type": "text/event-stream" } }));
  const requests = t.mock.fn(success => success({ coords: { latitude: 10, longitude: 106 } }));
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: requests } });
  t.after(() => { delete navigator.geolocation; });
  for (const message of ["quán gần mình", "quán gần mình"]) {
    await streamChatbot({ message, history: [] }, () => {}, new AbortController().signal, client);
  }
  assert.equal(requests.mock.callCount(), 2);
});

test("a failed location shows its reason and a retry that asks again", () => {
  const source = readFileSync(new URL("../src/components/assistant/message-list.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const exports = {};
  const imports = {
    "lucide-react": { MessageSquareText: () => null },
    "react": { useEffect: () => {}, useRef: initial => ({ current: initial }) },
    "react/jsx-runtime": jsxRuntime,
    "@/lib/chatbot-api": { chatbotError },
    "./answer-markdown": { AnswerMarkdown: () => null },
    "./comparison-table": { ComparisonTable: () => null },
    "./place-chips": { PlaceChips: () => null },
    "./assistant.module.css": {},
  };
  runInNewContext(outputText, { exports, require: name => imports[name] });
  for (const locale of ["vi", "en"]) {
    for (const [issue, key, retry] of [
      ["denied", "assistant.locationDenied", true],
      ["timeout", "assistant.locationTimeout", true],
      ["unsupported", "assistant.locationUnsupported", false],
    ]) {
      const markup = renderToStaticMarkup(createElement(exports.MessageList, {
        turns: [{ id: "t", question: "quán gần mình", text: "", status: "", places: [], comparison: [], phase: "complete", locationIssue: issue }],
        locale, t: (name, values) => translate(locale, name, values), onRetry: () => {},
      }));
      assert.ok(markup.includes(renderToStaticMarkup(createElement("p", null, translate(locale, key))).slice(3, -4)), issue);
      assert.equal(markup.includes("<button"), retry, issue);
    }
  }
});

test("location_required resends the same request once after done and Stop cancels the resend", async t => {
  const client = new ApiClient({ baseUrl: "http://gateway.test" });
  client.setSession({ accountId: "u", email: "u@example.test", accessToken: "tok", refreshToken: "ref" });
  const location = { latitude: 10.123456789, longitude: 106.123456789 };
  const body = { message: "Có chỗ nào để ngồi học?", history: [] };
  const calls = [];
  const events = [];
  let repeat = false;
  let signalLocation;
  let fix;
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition: (success, fail) => { fix = { success, fail }; signalLocation(); } },
  });
  t.after(() => { delete navigator.geolocation; });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const data = JSON.parse(options.body);
    calls.push(data);
    assert.equal(url, "http://gateway.test/api/chatbot/messages");
    const frame = repeat || (!data.location && !data.locationDenied)
      ? "event: location_required\ndata: {}\n\n"
      : `event: places\ndata: ${JSON.stringify({ places: [place] })}\n\n`;
    return new Response(frame + `event: done\ndata: ${JSON.stringify({ usage })}\n\n`, {
      headers: { "Content-Type": "text/event-stream" },
    });
  });
  const start = controller => {
    const locating = new Promise(resolve => { signalLocation = resolve; });
    const turn = streamChatbot(body, event => events.push(event), controller.signal, client);
    return { locating, turn };
  };

  const first = start(new AbortController());
  await first.locating;
  assert.deepEqual(events, [{ type: "location_required" }]);
  fix.success({ coords: location });
  await first.turn;
  assert.deepEqual(calls.splice(0), [body, { ...body, location }]);
  assert.deepEqual(events.splice(0).map(event => event.type), ["location_required", "places", "done"]);

  repeat = true;
  const denied = start(new AbortController());
  await denied.locating;
  fix.fail({ code: 1 });
  await assert.rejects(denied.turn, /requested location again/);
  assert.deepEqual(calls.splice(0), [body, { ...body, locationDenied: true }]);
  assert.deepEqual(events.splice(0), [{ type: "location_required" }, { type: "location_failed", issue: "denied" }]);

  const controller = new AbortController();
  const stopped = start(controller);
  await stopped.locating;
  controller.abort();
  fix.success({ coords: location });
  await assert.rejects(stopped.turn, { name: "AbortError" });
  assert.deepEqual(calls, [body]);
});

test("nearby place cards preserve distance and format it for both locales", () => {
  const source = readFileSync(new URL("../src/components/assistant/place-chips.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const exports = {};
  const imports = {
    "next/link": props => createElement("a", props),
    "lucide-react": { ArrowUpRight: () => null },
    "react/jsx-runtime": jsxRuntime,
    "@/lib/place-contract": { categoryDisplayName: () => "Cafe" },
    "./assistant.module.css": {},
  };
  runInNewContext(outputText, { exports, require: name => imports[name] });
  const [nearby] = contract.parseChatbotPlaces([{ ...place, distanceMeters: 1200, location: { latitude: 10 } }]);
  assert.deepEqual(nearby, { ...place, distanceMeters: 1200 });
  assert.equal(contract.parseChatbotPlaces([{ ...place, distanceMeters: -50 }]), null);
  for (const [locale, copy] of [["vi", "cách 1,2 km"], ["en", "1.2 km away"]]) {
    const markup = renderToStaticMarkup(createElement(exports.PlaceChips, {
      places: [nearby], locale, numbers: new Intl.NumberFormat(locale),
      t: (key, values) => translate(locale, key, values),
    }));
    assert.ok(markup.includes(copy));
  }
});

test("stop, clear and unmount cancel an assistant turn waiting for geolocation", async t => {
  const source = readFileSync(new URL("../src/components/assistant/use-assistant.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  const client = new ApiClient({ baseUrl: "http://gateway.test" });
  client.setSession({ accountId: "u", email: "u@example.test", accessToken: "tok", refreshToken: "ref" });
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected POST"); });
  const fixes = [];
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition: success => fixes.push(success) },
  });
  t.after(() => { delete navigator.geolocation; });

  for (const action of ["stop", "clear", "unmount"]) {
    const exports = {};
    const cleanups = [];
    let pending;
    const imports = {
      "react": {
        useEffect: effect => cleanups.push(effect()),
        useRef: current => ({ current }),
        useState: init => [init(), () => {}],
      },
      "@/lib/chatbot-api": {
        streamChatbot: (request, onEvent, signal) => {
          pending = streamChatbot(request, onEvent, signal, client);
          return pending;
        },
      },
      "@/lib/chatbot-contract": contract,
    };
    runInNewContext(outputText, {
      exports, require: name => imports[name], AbortController, crypto,
      sessionStorage: { getItem: () => null, removeItem: () => {} },
    });
    const turn = exports.useAssistant("u");
    assert.equal(turn.send("lấy các quán có vị trí gần tôi"), true);
    if (action === "unmount") cleanups[0]();
    else turn[action]();
    fixes.pop()({ coords: { latitude: 10.123456789, longitude: 106.123456789 } });
    await assert.rejects(pending, { name: "AbortError" });
  }
  assert.equal(fetch.mock.callCount(), 0);
});
