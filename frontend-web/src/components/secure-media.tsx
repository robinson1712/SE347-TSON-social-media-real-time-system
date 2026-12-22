"use client";
import { useEffect, useState, useSyncExternalStore, type ComponentProps } from "react";
import { api } from "@/lib/api-client";

const subscribeSession = (listener: () => void) => api.subscribe(listener);
const sessionVersion = () => api.getVersion();
const serverVersion = () => -1;
type Source = { path: string; epoch: number; url?: string; error?: string };

function useMediaSource(path: string): { url?: string; error?: string } {
  const epoch = useSyncExternalStore(subscribeSession, sessionVersion, serverVersion);
  const [source, setSource] = useState<Source | null>(null);
  const protectedMedia = path.startsWith("/api/media/");
  useEffect(() => {
    // Guests load too: the backend decides per request (media of PUBLIC Posts only).
    if (!protectedMedia) return;
    const controller = new AbortController();
    let active = true, objectUrl: string | undefined;
    const dispose = () => {
      active = false;
      controller.abort();
      if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = undefined; }
    };
    const unsubscribe = api.subscribe(() => { if (api.getVersion() !== epoch) dispose(); });
    void api.requestBlob(path, { signal: controller.signal }).then(blob => {
      if (!active || api.getVersion() !== epoch) return;
      objectUrl = URL.createObjectURL(blob);
      setSource({ path, epoch, url: objectUrl });
    }).catch(error => {
      if (active && api.getVersion() === epoch) setSource({ path, epoch, error: error instanceof Error ? error.message : "Không tải được media." });
    });
    return () => { unsubscribe(); dispose(); };
  }, [path, epoch, protectedMedia]);
  if (!protectedMedia) return { url: path };
  // Guard the render too: effects may not have cleaned up yet after a URL/account change.
  return source?.path === path && source.epoch === epoch && epoch === api.getVersion() ? source : {};
}

export function SecureImage({ src, alt, ...props }: Omit<ComponentProps<"img">, "src"> & { src: string }) {
  const source = useMediaSource(src);
  return <>
    <img {...props} src={source.url} alt={alt} aria-busy={!source.url && !source.error || undefined} />
    {source.error && <span className="media-error" role="status">{source.error}</span>}
  </>;
}

export function SecureVideo({ src, ...props }: Omit<ComponentProps<"video">, "src"> & { src: string }) {
  const source = useMediaSource(src);
  return <>
    <video {...props} src={source.url} aria-busy={!source.url && !source.error || undefined} />
    {source.error && <span className="media-error" role="status">{source.error}</span>}
  </>;
}
