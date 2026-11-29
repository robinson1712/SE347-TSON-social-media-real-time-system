"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError } from "@/lib/api-client";
import { Button } from "./ui/button";
import { PostCard } from "./post-card";
import { useSocial } from "./social-provider";
export function PostDetail({ id }: { id: string }) {
  const { posts, loadPost } = useSocial();
  const [state, setState] = useState<{ id: string; attempt: number; error: string; status: number }>({
    id: "",
    attempt: -1,
    error: "",
    status: 0,
  });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    loadPost(id)
      .then(() => { if (active) setState({ id, attempt: retry, error: "", status: 200 }); })
      .catch((cause) => {
        if (!active) return;
        const status = cause instanceof ApiError ? cause.status : 0;
        const error =
          status === 403
            ? "Bạn không có quyền xem bài viết này."
            : status === 404
              ? "Bài viết không tồn tại hoặc bạn không có quyền xem."
              : cause instanceof Error
                ? cause.message
                : "Could not load this post.";
        setState({ id, attempt: retry, error, status });
      });
    return () => { active = false; };
  }, [id, loadPost, retry]);
  const post = posts.find((p) => p.id === id);
  if (state.id !== id || state.attempt !== retry) return <p role="status">Loading post…</p>;
  if (state.error) {
    const deniedOrMissing = state.status === 403 || state.status === 404;
    return (
      <div
        className="empty-state"
        data-testid={state.status === 403 ? "post-access-denied" : state.status === 404 ? "post-not-found" : "post-load-error"}
        data-error-status={state.status || undefined}
      >
        <p role="alert">{state.error}</p>
        {!deniedOrMissing && <Button onClick={() => setRetry((value) => value + 1)}>Retry</Button>}
        <Link className="back-link" href="/">Return to feed</Link>
      </div>
    );
  }
  return post ? (
    <PostCard key={post.id} post={post} />
  ) : (
    <div className="empty-state" data-testid="post-not-found">
      <h2>Post not found</h2>
      <p>This post was deleted or is not available to your account.</p>
      <Link className="primary-btn" href="/">
        Return to feed
      </Link>
    </div>
  );
}
