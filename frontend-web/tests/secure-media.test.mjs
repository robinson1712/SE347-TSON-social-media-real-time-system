import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as uiError from "../src/lib/ui-error.ts";

const here = dirname(fileURLToPath(import.meta.url));
const secureMediaSource = readFileSync(
  join(here, "..", "src", "components", "secure-media.tsx"),
  "utf8",
);

test("secure-media removes CLS minHeight:140px, enforces reduced-motion/sanitization, and exposes allowAnonymous on SecureVideo", () => {
  assert.doesNotMatch(
    secureMediaSource,
    /minHeight:\s*["']140px["']/,
    "SecureImage must not force inline minHeight 140px over avatars/thumbnails",
  );
  assert.match(secureMediaSource, /motion-reduce:animate-none/);
  assert.match(secureMediaSource, /p-2 overflow-hidden/);
  assert.match(secureMediaSource, /sanitizeUiError\(/);
  assert.match(secureMediaSource, /export function SecureVideo[\s\S]*allowAnonymous = false/);
  assert.match(secureMediaSource, /inflightBlobs/, "deduplicates concurrent in-flight fetches");
  assert.match(secureMediaSource, /controller\.abort\(\)/, "aborts in-flight fetches on unmount and session epoch change");
  assert.match(secureMediaSource, /clearInflightMedia\(api\.getVersion\(\)\)/, "clears and revokes cache when session epoch changes");
});

test("secure-media bounded session-epoch LRU caches images (<=64), skips videos, and revokes all URLs on session change", async () => {
  const jsx = (type, props) => ({ type, props });
  let version = 1;
  let session = { accountId: "u-1", accessToken: "tok" };
  const listeners = new Set();
  const requested = [];
  const createdUrls = [];
  const revokedUrls = [];
  let seq = 0;

  const mockApi = {
    subscribe: fn => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getVersion: () => version,
    getSession: () => session,
    requestBlob: async (path, options) => {
      requested.push({ path, anonymous: options?.anonymous });
      if (path.endsWith(".mp4")) {
        return new Blob([new Uint8Array([1, 2, 3])], { type: "video/mp4" });
      }
      return new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
    },
  };

  const hooksState = new Map();
  let currentInstance = "a";
  const effects = [];
  const cleanups = new Map();

  const react = {
    useSyncExternalStore: (_sub, getSnap) => getSnap(),
    useState: init => {
      const key = `${currentInstance}:state`;
      if (!hooksState.has(key)) {
        hooksState.set(key, typeof init === "function" ? init() : init);
      }
      return [
        hooksState.get(key),
        next => {
          const prev = hooksState.get(key);
          hooksState.set(key, typeof next === "function" ? next(prev) : next);
        },
      ];
    },
    useEffect: cb => {
      const id = currentInstance;
      effects.push(() => {
        cleanups.get(id)?.();
        cleanups.set(id, cb());
      });
    },
  };

  const exports = {};
  runInNewContext(
    ts.transpileModule(secureMediaSource, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    {
      exports,
      AbortController,
      Blob,
      Promise,
      Map,
      Set,
      URL: {
        createObjectURL: () => {
          const url = `blob:test/${++seq}`;
          createdUrls.push(url);
          return url;
        },
        revokeObjectURL: url => {
          revokedUrls.push(url);
        },
      },
      require: name => {
        if (name === "react") return react;
        if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
        if (name === "@/lib/api-client") return { api: mockApi };
        if (name === "@/lib/ui-error") return uiError;
        return {};
      },
    },
  );

  const flush = async () => {
    for (const run of effects.splice(0)) run();
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };

  // Load 66 distinct images -> LRU cap 64 evicts and revokes the 2 oldest once unmounted.
  for (let i = 1; i <= 66; i++) {
    currentInstance = `img-${i}`;
    exports.SecureImage({ src: `/api/media/${i}/content/photo.png`, alt: `p${i}` });
    await flush();
    cleanups.get(currentInstance)?.();
    cleanups.delete(currentInstance);
  }
  assert.equal(exports.getMediaCacheSize(), 64, "LRU cache stays capped at 64 images");
  assert.equal(revokedUrls.length, 2, "evicted unused entries revoke their object URLs");

  // Re-mounting a cached image reuses cache without another network call.
  const beforeHit = requested.length;
  currentInstance = "img-hit";
  exports.SecureImage({ src: "/api/media/66/content/photo.png", alt: "hit" });
  await flush();
  assert.equal(requested.length, beforeHit, "cached image renders without re-fetching");

  // Video blobs are NOT placed in the LRU cache, and allowAnonymous forwards anonymous=true for guests.
  const beforeVideo = exports.getMediaCacheSize();
  session = null;
  currentInstance = "vid-1";
  exports.SecureVideo({ src: "/api/media/v1/content/clip.mp4", allowAnonymous: true });
  await flush();
  assert.equal(requested.at(-1).anonymous, true, "SecureVideo passes allowAnonymous to requestBlob");
  assert.equal(exports.getMediaCacheSize(), beforeVideo, "video blobs are not retained in image LRU cache");

  // Session epoch change revokes every cached object URL and empties the cache.
  const revokedBeforeSwitch = revokedUrls.length;
  version += 1;
  listeners.forEach(fn => fn());
  assert.equal(exports.getMediaCacheSize(), 0, "session epoch change clears the LRU cache");
  assert.ok(revokedUrls.length >= revokedBeforeSwitch + 64, "session epoch change revokes all cached object URLs");
});
