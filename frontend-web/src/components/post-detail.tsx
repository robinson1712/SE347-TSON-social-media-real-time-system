"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "./ui/button";
import { PostCardSkeleton } from "./ui/skeleton";
import { PostCard } from "./post-card";
import { useSocial } from "./social-provider";
import { DEFAULT_LOCALE, resolveLocaleTools, translate, type CopyKey, type Locale } from "@/lib/i18n";
import { POST_ACCESS_DENIED_MESSAGE, mapProfileError } from "@/lib/profile-contract";

const FALLBACK_VI: Record<string, string> = {
  "feed.loading": "Đang tải bảng tin…",
  "post.accessDeniedTitle": "Bài viết không khả dụng",
  "post.accessDeniedBody": POST_ACCESS_DENIED_MESSAGE,
  "post.backToFeed": "Quay lại bảng tin",
  "shell.retry": "Thử lại",
};

function safeLocale(social: unknown): {
  locale: Locale;
  t: (key: CopyKey, params?: Record<string, string | number>) => string;
} {
  if (typeof resolveLocaleTools === "function") {
    const tools = resolveLocaleTools(social as { locale?: unknown; setLocale?: (next: Locale) => void });
    return { locale: tools.locale, t: tools.t };
  }
  return {
    locale: DEFAULT_LOCALE,
    t: (key, params) =>
      typeof translate === "function"
        ? translate(DEFAULT_LOCALE, key, params)
        : FALLBACK_VI[String(key)] ?? String(key),
  };
}

function isDenied(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return status === 403 || status === 404;
}

export function PostDetail({ id }: { id: string }) {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const { posts, loadPost } = social;
  const [state, setState] = useState({ id: "", attempt: -1, error: "", denied: false });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    loadPost(id)
      .then(() => {
        if (active) setState({ id, attempt: retry, error: "", denied: false });
      })
      .catch((cause) => {
        if (!active) return;
        setState({
          id,
          attempt: retry,
          error: mapProfileError(cause, "post-access"),
          denied: isDenied(cause),
        });
      });
    return () => {
      active = false;
    };
  }, [id, loadPost, retry]);

  if (state.id !== id || state.attempt !== retry) {
    return (
      <div role="status" aria-label={t("feed.loading")}>
        <PostCardSkeleton count={1} />
      </div>
    );
  }

  const deniedView = (
    <div className="bento-shell">
      <div className="bento-core empty-state post-access-denied p-6" role="status">
        <h2>{t("post.accessDeniedTitle")}</h2>
        <p>{locale === "en" ? t("post.accessDeniedBody") : POST_ACCESS_DENIED_MESSAGE}</p>
        <Link className="primary-btn rounded-full" href="/">
          {t("post.backToFeed")}
        </Link>
      </div>
    </div>
  );

  if (state.denied) return deniedView;

  if (state.error) {
    return (
      <div className="bento-shell">
        <div className="bento-core empty-state p-6">
          <p role="alert">{state.error}</p>
          <Button onClick={() => setRetry((value) => value + 1)}>{t("shell.retry")}</Button>
          <Link className="back-link" href="/">
            {t("post.backToFeed")}
          </Link>
        </div>
      </div>
    );
  }

  const post = posts.find((p) => p.id === id);
  return post ? <PostCard key={post.id} post={post} /> : deniedView;
}
