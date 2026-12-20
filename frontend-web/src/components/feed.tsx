"use client";
import { useEffect, useRef, useState } from "react";
import { motion, useAnimationControls } from "motion/react";
import { Button } from "./ui/button";
import { LoadError } from "./load-error";
import { PostCard } from "./post-card";
import { useSocial } from "./social-provider";
import { filterFeedByRelationship } from "@/lib/relationships";
import { userSafeError } from "@/lib/ui-error";
export function Feed() {
  const { feedPosts: posts, self, friends, blocked, relationships, loading, hasMoreFeed, loadMoreFeed, setToast, loadStates, regionStatus, retryRegion } = useSocial();
  const feedStatus = regionStatus?.("feed") ?? "ready";
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  async function loadMore() {
    if (loadingMoreRef.current) return;
    loadingMoreRef.current = true; setLoadingMore(true);
    try { await loadMoreFeed(); } catch (cause) { setToast(userSafeError(cause, "Chưa tải thêm được bài viết. Vui lòng thử lại."), true); }
    finally { loadingMoreRef.current = false; setLoadingMore(false); }
  }
  const [filter, setFilter] = useState("recents");
  const contentMotion = useAnimationControls();
  const previousFilter = useRef(filter);
  useEffect(() => {
    if (previousFilter.current === filter) return;
    previousFilter.current = filter;
    void contentMotion.start({
      opacity: [0.96, 1],
      y: [4, 0],
      transition: { duration: 0.24, ease: [0.2, 0.8, 0.2, 1] },
    });
  }, [contentMotion, filter]);
  const list = filterFeedByRelationship(posts, filter, self.id, friends, blocked, relationships);
  return (
    <>
      <header className="feed-header">
        <h1 className="feed-title">Feeds</h1>
        <nav className="feed-filter-tabs" aria-label="Feed filters">
          {["recents", "friends", "popular"].map((value) => (
            <Button
              key={value}
              variant="ghost"
              className={`filter-tab ${filter === value ? "active" : ""}`}
              data-filter={value}
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {value[0].toUpperCase() + value.slice(1)}
            </Button>
          ))}
        </nav>
      </header>
      <div id="feedStream" className="feed-stream">
        {feedStatus === "error" && (
          <LoadError
            testId="feed-load-error"
            message="Chưa tải được bảng tin."
            hint={posts.length ? "Đang hiển thị dữ liệu đã tải trước đó." : undefined}
            retrying={Boolean(loadStates?.feed?.retrying)}
            onRetry={() => void retryRegion?.("feed")}
          />
        )}
        {filter === "friends" && <p role="status">Your server feed includes posts available from your connections.</p>}
        <motion.div id="dynamicPostsFeed" animate={contentMotion}>
          {list.length ? (
            list.map((post) => (
              <PostCard key={post.id} post={post} inFeed />
            ))
          ) : feedStatus === "error" ? null : (
            <div className="empty-state" data-feed-empty role="status">
              <span className="empty-symbol" aria-hidden="true">
                ✳
              </span>
              <h2>
                {loading || feedStatus === "loading" ? "Đang tải bài viết…" : "Chưa có bài viết nào"}
              </h2>
              <p>
                {filter === "friends"
                  ? "Xem bảng tin đề xuất để cập nhật bài viết mới."
                  : "Hãy chia sẻ trải nghiệm đầu tiên của bạn."}
              </p>
              {filter === "friends" && (
                <Button
                  type="button"
                  className="primary-btn h-auto"
                  data-action="show-recents"
                  onClick={() => setFilter("recents")}
                >
                  Xem bài viết gần đây
                </Button>
              )}
            </div>
          )}
        </motion.div>
        {hasMoreFeed && <Button variant="outline" disabled={loadingMore || loading} onClick={loadMore}>{loadingMore ? "Đang tải…" : "Xem thêm bài viết"}</Button>}
      </div>
    </>
  );
}
