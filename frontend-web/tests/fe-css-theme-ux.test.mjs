import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as i18n from "../src/lib/i18n.ts";
import * as placeContract from "../src/lib/place-contract.ts";
import * as placeFilterContract from "../src/lib/place-filter-contract.ts";
import * as proposalContract from "../src/lib/proposal-contract.ts";
import * as uiError from "../src/lib/ui-error.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r/g, "");

test("#238 CSS cascade, icons, overlays, mobile layout & off-palette cleanup", () => {
  const globals = read("../src/app/globals.css");
  const legacy = read("../src/app/legacy-layout.css");
  const assets = read("../src/app/assets.css");
  const loginCss = read("../src/app/login/login.css");
  const fanpageCss = read("../src/app/pages/fanpage.css");
  const dialogTsx = read("../src/components/ui/dialog.tsx");
  const buttonTsx = read("../src/components/ui/button.tsx");

  // A-05: legacy-layout imported inside @layer base and global textarea min-height removed
  assert.match(globals, /@import\s+"\.\/legacy-layout\.css"\s+layer\(base\);/);
  assert.doesNotMatch(legacy, /^textarea\s*\{[^}]*min-height:\s*100px/m);
  assert.doesNotMatch(legacy, /\.screen-content\s+form\s+label/);

  // A-04: no fill: currentColor on Lucide stroke icons, dynamic send-post-btn width, no minimize-composer squash
  assert.doesNotMatch(legacy, /\.action-svg\s*\{[^}]*fill:\s*currentColor/s);
  assert.doesNotMatch(legacy, /\.tool-btn\s+svg\s*\{[^}]*fill:\s*currentColor/s);
  assert.match(legacy, /\.send-post-btn\s*\{[^}]*padding:\s*0 16px[^}]*width:\s*auto[^}]*min-width:\s*76px/s);
  assert.doesNotMatch(legacy, /\.send-post-btn\s*\{[^}]*width:\s*(68|64|52)px/s);
  assert.doesNotMatch(legacy, /\.minimize-composer\s*\{/);

  // A-09 & B-03: remove mobile profile squeeze, remove grid on comment-sort-label, raise toast <1024px & sync fade
  assert.doesNotMatch(legacy, /\.profile-summary\s*\{\s*padding:\s*0 4px;/);
  assert.doesNotMatch(legacy, /\.comment-sort-label\s*\{[^}]*display:\s*grid/s);
  assert.match(legacy, /@media\s*\(max-width:\s*1023px\)\s*\{[^}]*\.toast-container\s*\{[^}]*bottom:\s*calc\(68px \+ env\(safe-area-inset-bottom, 0px\)\)/s);
  assert.match(legacy, /toastFadeOut\s+0\.25s\s+ease\s+3\.95s\s+forwards/);

  // A-03 & B-11: opaque comment-side-sheet with directional slide animation
  assert.match(globals, /\.platform-dialog\.comment-side-sheet\[data-slot="dialog-content"\][^{]*\{[^}]*background:\s*var\(--surface-solid\)/s);
  assert.doesNotMatch(globals, /animation:\s*none\s*!important/);
  assert.match(globals, /commentSheetSlideInRight/);
  assert.match(globals, /commentSheetSlideInUp/);

  // A-12 & B-09: remove <400px 34px icon shrink, add global reduced-motion, strip purple/neon hexes
  assert.doesNotMatch(globals, /@media\s*\(max-width:\s*399px\)\s*\{[^}]*width:\s*34px/s);
  assert.match(globals, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.doesNotMatch(legacy, /#7555b5|#ae8ad8|#5eead4/i);
  assert.doesNotMatch(assets, /#7555b5|#2e2c4a|#4b467a|#c7bfff|#5eead4/i);

  // A-06 & A-10: mobile login order:-1, rounded-2xl fanpage tabs, dialog header padding, button blur cleanup
  assert.match(loginCss, /@media\s*\(max-width:\s*960px\)[\s\S]*\.login-form-side\s*\{[^}]*order:\s*-1/s);
  assert.match(fanpageCss, /\.fanpage-tabs\s*\{[^}]*border-radius:\s*1rem/s);
  assert.match(dialogTsx, /px-7 sm:px-0 sm:pr-8/);
  assert.doesNotMatch(buttonTsx, /destructive:[\s\S]*backdrop-blur/);
  assert.doesNotMatch(buttonTsx, /outline:[\s\S]*backdrop-blur/);
  assert.doesNotMatch(buttonTsx, /secondary:[\s\S]*backdrop-blur/);
});

test("#239 & #231 Assistant, Layout FOUC script, and Route localization", () => {
  const assistantCss = read("../src/components/assistant/assistant.module.css");
  const layoutTsx = read("../src/app/layout.tsx");
  const notFoundTsx = read("../src/app/not-found.tsx");
  const postPageTsx = read("../src/app/post/[id]/page.tsx");
  const registerPageTsx = read("../src/app/register/page.tsx");
  const loginTsx = read("../src/components/login-screen.tsx");
  const resetTsx = read("../src/components/password-reset-dialog.tsx");
  const discoveryTsx = read("../src/components/place-discovery.tsx");

  // The retry button stays under its message, on one line, with a 44 px touch target.
  assert.match(assistantCss, /\.failure\s*\{[^}]*flex-direction:\s*column/s);
  assert.match(assistantCss, /\.failure \.secondary\s*\{[^}]*min-height:\s*44px;[^}]*white-space:\s*nowrap/s);

  // Assistant: resize:none, single focus ring, send text var(--accent-fg), scrollable table padding
  assert.match(assistantCss, /\.composeRow\s+textarea\s*\{[^}]*resize:\s*none/s);
  assert.match(assistantCss, /\.send\s*\{[^}]*color:\s*var\(--accent-fg\)/s);
  assert.match(assistantCss, /\.table\s+th:last-child,\s*\.table\s+td:last-child\s*\{[^}]*padding-inline-end:\s*1\.25rem/s);

  // Layout FOUC pre-paint script
  assert.match(layoutTsx, /vibesocial\.theme\.mode/);
  assert.match(layoutTsx, /dataset\.theme/);
  assert.match(layoutTsx, /dangerouslySetInnerHTML/);

  // Localized routes & auth sanitization/placeholders
  assert.match(notFoundTsx, /Không tìm thấy trang này/);
  assert.match(notFoundTsx, /Page not found/);
  assert.match(postPageTsx, /Bài viết · VibeSocial/);
  assert.match(registerPageTsx, /Đăng ký · VibeSocial/);
  assert.match(loginTsx, /document\.title\s*=/);
  assert.match(loginTsx, /userSafeError\(/);
  assert.match(loginTsx, /isEn \? "you@example\.com" : "ban@vidu\.com"/);
  assert.match(resetTsx, /sanitizeUiError\(/);

  // PlaceDiscovery uses semantic tokens instead of hardcoded dark hexes
  assert.doesNotMatch(discoveryTsx, /#d6b685|#7da8cc/i);
});

test("#231 & A-11: PlaceDiscovery passes anonymous:!authenticated and renders uniform fallback cover", async () => {
  const jsx = (type, props, key) => ({ type, key, props });
  const flatten = tree =>
    Array.isArray(tree)
      ? tree.flatMap(flatten)
      : tree && typeof tree === "object"
        ? [tree, ...flatten(tree.props?.children)]
        : [];
  const tick = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };

  async function runWithSession(session) {
    const slots = [];
    const effects = [];
    let cursor = 0;
    const seen = { places: [], amenities: [], areas: [] };
    const hooks = {
      useRef: v => (slots[cursor++] ??= { current: v }),
      useState: v => {
        const i = cursor++;
        if (!(i in slots)) slots[i] = typeof v === "function" ? v() : v;
        return [slots[i], next => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }];
      },
      useEffect: (cb, deps) => {
        const i = cursor++;
        const prev = slots[i];
        if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
          slots[i] = { deps, cleanup: prev?.cleanup };
          effects.push(() => {
            slots[i].cleanup?.();
            slots[i].cleanup = cb();
          });
        }
      },
    };
    const exports = {};
    runInNewContext(
      ts.transpileModule(read("../src/components/place-discovery.tsx"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
      }).outputText,
      {
        exports,
        Error,
        Promise,
        AbortController,
        setTimeout,
        clearTimeout,
        require: name => {
          if (name === "react") return hooks;
          if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
          if (name === "next/link") return { __esModule: true, default: "a" };
          if (name === "@/lib/api-client") return { api: { request: async () => ({}), getSession: () => session }, SessionChangedError: Error };
          if (name === "./social-provider") return { useSocial: () => ({ session, locale: "vi", setLocale() {} }) };
          if (name === "./secure-media") return { SecureImage: "SecureImage" };
          if (name === "@/lib/i18n") return i18n;
          if (name === "@/lib/place-contract") return placeContract;
          if (name === "@/lib/place-filter-contract") return placeFilterContract;
          if (name === "@/lib/proposal-contract") return proposalContract;
          if (name === "@/lib/ui-error") return uiError;
          if (name === "./ui/button") return { Button: "button" };
          if (name === "./ui/input") return { Input: "input" };
          if (name === "./ui/skeleton") return { Skeleton: "Skeleton", PlaceCardSkeleton: "PlaceCardSkeleton" };
          return new Proxy({}, { get: (_, k) => String(k) });
        },
      },
    );

    const render = () => {
      cursor = 0;
      const tree = exports.PlaceDiscovery({
        requestPlaces: async (path, options) => {
          seen.places.push({ path, options });
          return {
            content: [
              {
                id: "no-cover-1",
                name: "Quán Không Bìa",
                primaryCategoryId: "cafe",
                secondaryCategoryIds: [],
                businessStatus: "ACTIVE",
                recordStatus: "ACTIVE",
                location: { address: "12 Nguyễn Huệ", latitude: 10.77, longitude: 106.7 },
                rating: 4.4,
                reviewCount: 5,
                coverImageUrl: null,
              },
            ],
            page: 0,
            size: 12,
            totalElements: 1,
            totalPages: 1,
            last: true,
          };
        },
        requestAmenities: async options => {
          seen.amenities.push(options);
          return [];
        },
        requestAreas: async options => {
          seen.areas.push(options);
          return [];
        },
      });
      for (const fn of effects.splice(0)) fn();
      return flatten(tree);
    };

    render();
    await tick();
    const nodes = render();
    return { seen, nodes };
  }

  const guest = await runWithSession(null);
  assert.equal(guest.seen.places[0].options.anonymous, true);
  assert.equal(guest.seen.amenities[0].anonymous, true);
  assert.equal(guest.seen.areas[0].anonymous, true);
  assert.ok(guest.nodes.some(n => n.props?.["data-testid"] === "place-card-cover-fallback-no-cover-1"));

  const authed = await runWithSession({ accountId: "u-1", accessToken: "tok" });
  assert.equal(authed.seen.places[0].options.anonymous, false);
  assert.equal(authed.seen.amenities[0].anonymous, false);
  assert.equal(authed.seen.areas[0].anonymous, false);
});

test("B-10: Assistant MessageList resets followAnswer and scrolls to bottom when a new turn is added", () => {
  const jsx = (type, props) => ({ type, props });
  const refs = [];
  let refCursor = 0;
  let effectCb = null;
  const hooks = {
    useRef: init => {
      const i = refCursor++;
      if (!(i in refs)) refs[i] = { current: init };
      return refs[i];
    },
    useEffect: cb => {
      effectCb = cb;
    },
  };
  const exports = {};
  runInNewContext(
    ts.transpileModule(read("../src/components/assistant/message-list.tsx"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    {
      exports,
      Intl,
      require: name => {
        if (name === "react") return hooks;
        if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
        if (name === "lucide-react") return { MessageSquareText: "svg" };
        if (name === "@/lib/chatbot-api") return { chatbotError: () => ({ key: "shell.loadFailed", retryable: false }) };
        if (name === "./answer-markdown") return { AnswerMarkdown: "div" };
        if (name === "./comparison-table") return { ComparisonTable: "div" };
        if (name === "./place-chips") return { PlaceChips: "div" };
        if (name === "./assistant.module.css") return {};
        return {};
      },
    },
  );

  const turn1 = { id: "t1", question: "Q1", text: "A1", status: "", places: [], comparison: [], phase: "complete" };
  const turn2 = { id: "t2", question: "Q2", text: "", status: "Searching", places: [], comparison: [], phase: "streaming" };
  const fakeList = { scrollTop: 0, scrollHeight: 500, clientHeight: 200 };

  refCursor = 0;
  const firstTree = exports.MessageList({ turns: [turn1], locale: "vi", t: k => k, onRetry: () => {} });
  refs[0].current = fakeList;
  effectCb();
  assert.equal(fakeList.scrollTop, 500, "initial turn scrolls to bottom");

  // User scrolls back up -> followAnswer becomes false
  fakeList.scrollTop = 40;
  firstTree.props.onScroll({ currentTarget: fakeList });
  fakeList.scrollHeight = 560;
  refCursor = 0;
  exports.MessageList({ turns: [{ ...turn1, text: "A1 updated" }], locale: "vi", t: k => k, onRetry: () => {} });
  effectCb();
  assert.equal(fakeList.scrollTop, 40, "respects reader scroll position within same turn");

  // User submits a new question (turns.length increases) -> followAnswer resets to true and scrolls to bottom
  fakeList.scrollHeight = 720;
  refCursor = 0;
  exports.MessageList({ turns: [turn1, turn2], locale: "vi", t: k => k, onRetry: () => {} });
  effectCb();
  assert.equal(fakeList.scrollTop, 720, "new turn resets followAnswer and scrolls into view");
});

test("PR #248 Blocker #2: #privacyMenu, DropdownMenu, Popover, and EmojiPicker sit above AntModal (70) & Dialog (80) and below ShareFlight (120) & Toast (9999)", () => {
  const appShellTsx = read("../src/components/app-shell.tsx");
  const dialogTsx = read("../src/components/ui/dialog.tsx");
  const dropdownTsx = read("../src/components/ui/dropdown-menu.tsx");
  const popoverTsx = read("../src/components/ui/popover.tsx");
  const composerTsx = read("../src/components/composer.tsx");
  const legacyCss = read("../src/app/legacy-layout.css");

  const antModalMatch = appShellTsx.match(/zIndex=\{(\d+)\}/);
  assert.ok(antModalMatch, "AntModal defines explicit zIndex");
  const antModalZ = Number(antModalMatch[1]);

  const dialogZs = [...dialogTsx.matchAll(/z-\[(\d+)\]/g)].map(m => Number(m[1]));
  assert.ok(dialogZs.length >= 2, "Dialog overlay and content define z-[N]");
  const dialogZ = Math.max(...dialogZs);

  const dropdownContentMatch = dropdownTsx.match(/data-slot="dropdown-menu-content"[\s\S]*?z-\[(\d+)\]/);
  const dropdownSubMatch = dropdownTsx.match(/data-slot="dropdown-menu-sub-content"[\s\S]*?z-\[(\d+)\]/);
  const popoverMatch = popoverTsx.match(/data-slot="popover-content"[\s\S]*?z-\[(\d+)\]/);
  const emojiMatch = composerTsx.match(/id="emojiMenu"[\s\S]*?z-\[(\d+)\]/);
  assert.ok(dropdownContentMatch, "DropdownMenuContent defines z-[N]");
  assert.ok(dropdownSubMatch, "DropdownMenuSubContent defines z-[N]");
  assert.ok(popoverMatch, "PopoverContent defines z-[N]");
  assert.ok(emojiMatch, "EmojiPicker #emojiMenu defines z-[N]");
  assert.doesNotMatch(dropdownTsx, /\bz-50\b/, "DropdownMenu must not fall back to z-50");
  assert.doesNotMatch(popoverTsx, /\bz-50\b/, "Popover must not fall back to z-50");
  assert.match(composerTsx, /<DropdownMenuContent[\s\S]*?id="privacyMenu"/, "#privacyMenu renders via DropdownMenuContent");
  assert.doesNotMatch(composerTsx, /id="privacyMenu"[^>]*z-(?:50|\[70\]|\[80\])/, "#privacyMenu must not lower z-index below z-[90]");

  const shareFlightMatch = legacyCss.match(/\.share-flight\s*\{[^}]*z-index:\s*(\d+)/s);
  const toastMatch = legacyCss.match(/\.toast-container\s*\{[^}]*z-index:\s*(\d+)/s);
  assert.ok(shareFlightMatch, ".share-flight defines z-index");
  assert.ok(toastMatch, ".toast-container defines z-index");

  const shareFlightZ = Number(shareFlightMatch[1]);
  const toastZ = Number(toastMatch[1]);
  const overlayZs = [
    Number(dropdownContentMatch[1]),
    Number(dropdownSubMatch[1]),
    Number(popoverMatch[1]),
    Number(emojiMatch[1]),
  ];

  assert.equal(antModalZ, 70);
  assert.equal(dialogZ, 80);
  assert.equal(shareFlightZ, 120);
  assert.equal(toastZ, 9999);
  for (const z of overlayZs) {
    assert.ok(z > antModalZ, `overlay z-index ${z} must exceed AntModal (${antModalZ})`);
    assert.ok(z > dialogZ, `overlay z-index ${z} must exceed Dialog (${dialogZ})`);
    assert.ok(z < shareFlightZ, `overlay z-index ${z} must sit below ShareFlightOverlay (${shareFlightZ})`);
    assert.ok(z < toastZ, `overlay z-index ${z} must sit below .toast-container (${toastZ})`);
  }
});

test("PR #248 Suggestions #6, #9, #10: reduced-motion comment sheet, Guest 404 h1, locale-aware formatting, and CSS/dead-code hygiene", () => {
  const globals = read("../src/app/globals.css");
  const legacy = read("../src/app/legacy-layout.css");
  const notFound = read("../src/app/not-found.tsx");
  const socialProvider = read("../src/components/social-provider.tsx");
  const adaptersTs = read("../src/lib/adapters.ts");
  const fanpageApiTs = read("../src/lib/fanpage-api.ts");
  const fanpageAdminsTsx = read("../src/components/fanpage-admins-panel.tsx");

  // Suggestion #6: .comment-side-sheet animation rules do not use !important so prefers-reduced-motion overrides cleanly
  assert.doesNotMatch(globals, /commentSheetSlide(?:In|Out)(?:Right|Up|Down)[^;]*!important/);

  // Suggestion #9: Guest 404 renders <h1>
  assert.match(notFound, /<h1>\{isEn \? "Page not found" : "Không tìm thấy trang này"\}<\/h1>/);

  // Suggestion #10: duplicate 420px post-actions-footer rule removed from legacy-layout.css
  assert.doesNotMatch(legacy, /@media\s*\(max-width:\s*420px\)\s*\{\s*\.post-actions-footer/);

  // Suggestion #10: no hardcoded toLocaleString("vi") in social-provider.tsx or adapters.ts
  assert.doesNotMatch(socialProvider, /toLocaleString\(\s*["']vi["']\s*\)/);
  assert.doesNotMatch(adaptersTs, /toLocaleString\(\s*["']vi["']\s*\)/);

  // Suggestion #10: dead fanpage exports removed & fanpage role labels localized
  assert.doesNotMatch(fanpageApiTs, /function\s+(?:updateFanpage|deleteFanpage)\s*\(/);
  assert.match(fanpageAdminsTsx, /t\("fanpage\.roleAdmin"\)/);
  assert.match(fanpageAdminsTsx, /t\("fanpage\.roleEditor"\)/);
});
