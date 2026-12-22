"use client";
import { useEffect, useState, useSyncExternalStore, type ComponentProps } from "react";
import { api } from "@/lib/api-client";
import { sanitizeUiError } from "@/lib/ui-error";

const subscribeSession = (listener: () => void) => api.subscribe(listener);
const sessionVersion = () => api.getVersion();
const serverVersion = () => -1;
type Source = { path: string; epoch: number; url?: string; error?: string };

interface InflightEntry {
  promise: Promise<Blob>;
  controller: AbortController;
  consumers: number;
}

interface CachedMediaEntry {
  url: string;
  epoch: number;
  refs: number;
  evicted: boolean;
}

export const MEDIA_LRU_LIMIT = 64;
const MAX_CACHEABLE_IMAGE_BYTES = 5 * 1024 * 1024;

let trackedEpoch = -1;
let epochWatcherBound = false;
const inflightBlobs = new Map<string, InflightEntry>();
const mediaLru = new Map<string, CachedMediaEntry>();

function revokeEntryIfUnused(entry: CachedMediaEntry): void {
  if (entry.evicted && entry.refs <= 0) {
    URL.revokeObjectURL(entry.url);
  }
}

function evictOverflow(): void {
  while (mediaLru.size > MEDIA_LRU_LIMIT) {
    const oldestKey = mediaLru.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = mediaLru.get(oldestKey);
    mediaLru.delete(oldestKey);
    if (oldest) {
      oldest.evicted = true;
      revokeEntryIfUnused(oldest);
    }
  }
}

function peekCachedEntry(cacheKey: string, epoch: number): CachedMediaEntry | undefined {
  if (trackedEpoch !== epoch) return undefined;
  const entry = mediaLru.get(cacheKey);
  if (!entry || entry.epoch !== epoch || entry.evicted) return undefined;
  return entry;
}

function touchCachedEntry(cacheKey: string, entry: CachedMediaEntry): void {
  if (mediaLru.get(cacheKey) === entry) {
    mediaLru.delete(cacheKey);
    mediaLru.set(cacheKey, entry);
  }
}

function putCachedImage(cacheKey: string, epoch: number, blob: Blob): CachedMediaEntry | null {
  if (trackedEpoch !== epoch) return null;
  if (!blob.type.startsWith("image/") || blob.size > MAX_CACHEABLE_IMAGE_BYTES) {
    return null;
  }
  const existing = peekCachedEntry(cacheKey, epoch);
  if (existing) {
    touchCachedEntry(cacheKey, existing);
    return existing;
  }
  const entry: CachedMediaEntry = {
    url: URL.createObjectURL(blob),
    epoch,
    refs: 0,
    evicted: false,
  };
  mediaLru.set(cacheKey, entry);
  evictOverflow();
  return entry;
}

export function clearInflightMedia(nextEpoch = api.getVersion()): void {
  for (const entry of inflightBlobs.values()) {
    entry.controller.abort();
  }
  inflightBlobs.clear();
  for (const cached of mediaLru.values()) {
    cached.evicted = true;
    URL.revokeObjectURL(cached.url);
  }
  mediaLru.clear();
  trackedEpoch = nextEpoch;
}

export function getMediaCacheSize(): number {
  return mediaLru.size;
}

function ensureEpochWatcher(): void {
  if (epochWatcherBound) return;
  epochWatcherBound = true;
  api.subscribe(() => {
    const nextEpoch = api.getVersion();
    if (trackedEpoch !== -1 && nextEpoch !== trackedEpoch) {
      clearInflightMedia(nextEpoch);
    }
  });
}

function acquireProtectedBlob(
  path: string,
  epoch: number,
  allowAnonymous = false,
): { promise: Promise<Blob>; release: () => void } {
  if (trackedEpoch !== epoch) {
    clearInflightMedia(epoch);
  }

  const cacheKey = `${allowAnonymous ? "anon:" : "auth:"}${path}`;
  let entry = inflightBlobs.get(cacheKey);
  if (!entry) {
    const controller = new AbortController();
    const { signal } = controller;
    const promise = (async () => {
      try {
        return await api.requestBlob(path, { signal, anonymous: allowAnonymous && !api.getSession() });
      } finally {
        if (inflightBlobs.get(cacheKey)?.controller === controller) {
          inflightBlobs.delete(cacheKey);
        }
      }
    })();
    entry = { promise, controller, consumers: 0 };
    inflightBlobs.set(cacheKey, entry);
  }

  entry.consumers += 1;
  let released = false;
  const currentEntry = entry;
  return {
    promise: currentEntry.promise,
    release: () => {
      if (released) return;
      released = true;
      currentEntry.consumers -= 1;
      if (currentEntry.consumers <= 0 && inflightBlobs.get(cacheKey) === currentEntry) {
        currentEntry.controller.abort();
        inflightBlobs.delete(cacheKey);
      }
    },
  };
}

function useMediaSource(
  path: string,
  allowAnonymous = false,
  fallbackError = "Không tải được ảnh.",
): { url?: string; error?: string } {
  const epoch = useSyncExternalStore(subscribeSession, sessionVersion, serverVersion);
  const protectedMedia = path.startsWith("/api/media/");
  const cacheKey = `${allowAnonymous ? "anon:" : "auth:"}${path}`;
  const initialCached = protectedMedia && epoch === api.getVersion() ? peekCachedEntry(cacheKey, epoch) : undefined;
  const [source, setSource] = useState<Source | null>(() =>
    initialCached ? { path, epoch, url: initialCached.url } : null,
  );

  useEffect(() => {
    ensureEpochWatcher();
    if (!protectedMedia || (!allowAnonymous && !api.getSession())) return;
    if (trackedEpoch !== epoch) {
      clearInflightMedia(epoch);
    }

    let active = true;
    let ownedUrl: string | undefined;
    let retainedEntry: CachedMediaEntry | undefined;
    let request: { promise: Promise<Blob>; release: () => void } | undefined;

    const dispose = () => {
      active = false;
      request?.release();
      request = undefined;
      if (retainedEntry) {
        retainedEntry.refs = Math.max(0, retainedEntry.refs - 1);
        revokeEntryIfUnused(retainedEntry);
        retainedEntry = undefined;
      }
      if (ownedUrl) {
        URL.revokeObjectURL(ownedUrl);
        ownedUrl = undefined;
      }
    };

    const unsubscribe = api.subscribe(() => {
      if (api.getVersion() !== epoch) {
        clearInflightMedia(api.getVersion());
        dispose();
      }
    });

    const cached = peekCachedEntry(cacheKey, epoch);
    if (cached) {
      touchCachedEntry(cacheKey, cached);
      cached.refs += 1;
      retainedEntry = cached;
      void Promise.resolve().then(() => {
        if (!active || api.getVersion() !== epoch) return;
        setSource(prev =>
          prev?.path === path && prev.epoch === epoch && prev.url === cached.url
            ? prev
            : { path, epoch, url: cached.url },
        );
      });
      return () => {
        unsubscribe();
        dispose();
      };
    }

    request = acquireProtectedBlob(path, epoch, allowAnonymous);
    void request.promise
      .then(blob => {
        if (!active || api.getVersion() !== epoch) return;
        const stored = putCachedImage(cacheKey, epoch, blob);
        if (stored) {
          stored.refs += 1;
          retainedEntry = stored;
          setSource({ path, epoch, url: stored.url });
        } else {
          ownedUrl = URL.createObjectURL(blob);
          setSource({ path, epoch, url: ownedUrl });
        }
      })
      .catch(error => {
        if (active && api.getVersion() === epoch) {
          setSource({ path, epoch, error: sanitizeUiError(error, fallbackError) });
        }
      });

    return () => {
      unsubscribe();
      dispose();
    };
  }, [path, epoch, protectedMedia, allowAnonymous, cacheKey, fallbackError]);

  if (!protectedMedia) return { url: path };
  if (initialCached) return { url: initialCached.url };
  // Guard the render too: effects may not have cleaned up yet after a URL/account change.
  return source?.path === path && source.epoch === epoch && epoch === api.getVersion() ? source : {};
}

export function SecureImage({
  src,
  alt,
  className,
  style,
  allowAnonymous = false,
  ...props
}: Omit<ComponentProps<"img">, "src"> & { src: string; allowAnonymous?: boolean }) {
  const source = useMediaSource(src, allowAnonymous, "Không tải được ảnh.");
  return (
    <>
      <img
        {...props}
        className={className}
        style={!source.url ? { ...style, display: "none" } : style}
        src={source.url}
        alt={alt}
        aria-busy={(!source.url && !source.error) || undefined}
      />
      {!source.url && !source.error && (
        <span
          aria-hidden="true"
          className={`block animate-pulse motion-reduce:animate-none rounded-xl ${className ?? ""}`}
          style={{ backgroundColor: "var(--surface-subtle)", ...style }}
        />
      )}
      {source.error && (
        <span
          className={`media-error flex items-center justify-center rounded-xl text-xs font-medium p-2 overflow-hidden text-center ${className ?? ""}`}
          style={{
            backgroundColor: "var(--surface-subtle)",
            color: "var(--text-sub)",
            ...style,
          }}
          role="status"
        >
          {source.error}
        </span>
      )}
    </>
  );
}

export function SecureVideo({
  src,
  allowAnonymous = false,
  ...props
}: Omit<ComponentProps<"video">, "src"> & { src: string; allowAnonymous?: boolean }) {
  const source = useMediaSource(src, allowAnonymous, "Không tải được video.");
  return (
    <>
      <video {...props} src={source.url} aria-busy={(!source.url && !source.error) || undefined} />
      {source.error && (
        <span className="media-error" role="status">
          {source.error}
        </span>
      )}
    </>
  );
}

export function SecureAudio({
  src,
  allowAnonymous = false,
  ...props
}: Omit<ComponentProps<"audio">, "src"> & { src: string; allowAnonymous?: boolean }) {
  const source = useMediaSource(src, allowAnonymous, "Không tải được tệp âm thanh.");
  return (
    <>
      <audio {...props} src={source.url} aria-busy={(!source.url && !source.error) || undefined} />
      {source.error && (
        <span className="media-error text-xs" role="status">
          {source.error}
        </span>
      )}
    </>
  );
}

export function SecureAttachmentLink({
  src,
  fileName,
  label,
  allowAnonymous = false,
  className,
}: {
  src: string;
  fileName: string;
  label: string;
  allowAnonymous?: boolean;
  className?: string;
}) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");
  const protectedMedia = src.startsWith("/api/media/");

  async function handleDownload() {
    if (downloading) return;
    setError("");
    if (!protectedMedia) {
      if (typeof document !== "undefined") {
        const anchor = document.createElement("a");
        anchor.href = src;
        anchor.download = fileName;
        anchor.rel = "noopener noreferrer";
        anchor.target = "_blank";
        anchor.click();
      }
      return;
    }
    setDownloading(true);
    try {
      const blob = await api.requestBlob(src, {
        anonymous: allowAnonymous && !api.getSession(),
      });
      const objectUrl = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = fileName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      } finally {
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      }
    } catch (cause) {
      setError(sanitizeUiError(cause, "Không thể tải tệp đính kèm."));
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="inline-flex flex-col gap-1" data-testid="chat-document-attachment">
      <button
        type="button"
        onClick={() => void handleDownload()}
        disabled={downloading}
        className={
          className ??
          "inline-flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3 py-2 text-xs font-semibold text-[var(--text-main)] hover:border-[var(--border-accent)] cursor-pointer disabled:opacity-60"
        }
        aria-busy={downloading || undefined}
      >
        <span className="truncate max-w-[200px]">{fileName}</span>
        <span className="shrink-0 opacity-75">{downloading ? "…" : label}</span>
      </button>
      {error && (
        <span className="media-error text-xs" role="status">
          {error}
        </span>
      )}
    </div>
  );
}
