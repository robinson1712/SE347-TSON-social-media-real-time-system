"use client";
import { useEffect, useRef, useState } from "react";
import {
  AnimatePresence,
  motion,
} from "motion/react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useSocial } from "./social-provider";
import { resolveLocaleTools } from "@/lib/i18n";
import type { Attachment, Preview } from "@/lib/types";
import { SecureImage, SecureVideo } from "./secure-media";
export function MediaGrid({ items }: { items: Attachment[] }) {
  const social = useSocial();
  const { setPreview } = social;
  const { locale } = resolveLocaleTools(social);
  const isEn = locale === "en";
  return (
    <div className="media-grid">
      {items.map((media) => (
        <motion.button
          key={media.url}
          layoutId={`grid-media-${media.url}`}
          className="media-tile"
          onClick={() =>
            setPreview({ ...media, layoutId: `grid-media-${media.url}` })
          }
          aria-label={isEn ? `Open ${media.name}` : `Mở ${media.name}`}
        >
          {media.type === "video" ? (
            <>
              <SecureVideo
                src={media.url}
                muted
                preload="metadata"
                aria-label={media.name}
              />
              <b className="video-indicator" aria-hidden>
                ▶
              </b>
            </>
          ) : (
            <SecureImage src={media.url} alt={media.name} />
          )}
          <span>{media.name}</span>
        </motion.button>
      ))}
    </div>
  );
}
function VideoPreview({
  media,
  onError,
}: {
  media: Attachment;
  onError: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    return () => video?.pause();
  }, []);
  return (
    <SecureVideo
      ref={ref}
      src={media.url}
      controls
      playsInline
      preload="metadata"
      aria-label={media.name}
      onError={onError}
    />
  );
}
export function Viewers() {
  const social = useSocial();
  const { preview, setPreview, previewFocus, posts, people, fanpageProfiles } = social;
  const { locale } = resolveLocaleTools(social);
  const isEn = locale === "en";
  const [failed, setFailed] = useState<string | null>(null);
  const [lastPreview, setLastPreview] = useState<Preview | null>(preview);
  if (preview && preview !== lastPreview) {
    setLastPreview(preview);
  }
  const activePreview = preview ?? lastPreview;
  const sourcePost = activePreview?.postId
    ? posts.find((post) => post.id === activePreview.postId)
    : undefined;
  // BR-17: never resolve or link the manager's personal profile for Fanpage-authored post media.
  const sourcePageId = activePreview?.pageId || sourcePost?.pageId || "";
  const sourceFanpageName = sourcePageId
    ? (fanpageProfiles?.[sourcePageId]?.name || "Fanpage")
    : "";
  const sourceAuthor = sourcePageId
    ? undefined
    : sourcePost
      ? (activePreview?.author ?? people.find((person) => person.id === sourcePost.authorId))
      : activePreview?.author;
  const postImages =
    activePreview?.type === "image" && sourcePost
      ? (sourcePost.media ?? [])
          .map((media, index) => ({ media, index }))
          .filter(({ media }) => media.type === "image")
      : [];
  const imageIndex = postImages.findIndex(
    ({ media }) => media.url === activePreview?.url,
  );
  function navigatePostImage(direction: -1 | 1) {
    if (!sourcePost || imageIndex < 0) return;
    const nextIndex = imageIndex + direction;
    const next = postImages[nextIndex];
    if (!next) return;
    setFailed(null);
    setPreview({
      ...next.media,
      postId: sourcePost.id,
      ...(sourcePageId ? { pageId: sourcePageId } : (sourceAuthor ? { author: sourceAuthor } : {})),
      layoutId: activePreview?.layoutId?.startsWith("grid-media-")
        ? `grid-media-${next.media.url}`
        : `post-${sourcePost.id}-${next.index}`,
    });
  }
  return (
    <>
      <Dialog
        open={!!preview}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
      >
        <DialogContent
          className="platform-dialog media-dialog"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            previewFocus.current?.focus({ preventScroll: true });
          }}
          onKeyDown={(event) => {
            if (
              event.target instanceof HTMLElement &&
              event.target.closest(
                'input,textarea,select,[contenteditable="true"]',
              )
            )
              return;
            if (imageIndex < 0) return;
            if (event.key === "ArrowLeft" && imageIndex > 0) {
              event.preventDefault();
              navigatePostImage(-1);
            } else if (
              event.key === "ArrowRight" &&
              imageIndex < postImages.length - 1
            ) {
              event.preventDefault();
              navigatePostImage(1);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {activePreview?.type === "video"
                ? (isEn ? "Video attachment" : "Tệp video")
                : (isEn ? "Image attachment" : "Tệp hình ảnh")}
            </DialogTitle>
            <DialogDescription>{activePreview?.name}</DialogDescription>
          </DialogHeader>
          {activePreview && (
            <div
              className="attachment-viewer"
              data-testid="media-preview-frame"
            >
              <AnimatePresence initial={false} mode="wait">
                <motion.div
                  key={activePreview.url}
                  layoutId={activePreview.layoutId}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.16 }}
                  className="attachment-viewer-media"
                >
                  {activePreview.type === "video" ? (
                    <VideoPreview
                      media={activePreview}
                      onError={() => setFailed(activePreview.url)}
                    />
                  ) : (
                    <SecureImage src={activePreview.url} alt={activePreview.name} />
                  )}
                </motion.div>
              </AnimatePresence>
              {postImages.length > 1 && imageIndex >= 0 && (
                <div
                  className="media-image-navigation"
                  aria-label={isEn ? "Images in this post" : "Ảnh trong bài viết này"}
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="media-image-nav-button"
                    data-testid="media-previous-image"
                    aria-label={isEn ? "Previous image" : "Ảnh trước"}
                    disabled={imageIndex === 0}
                    onClick={() => navigatePostImage(-1)}
                  >
                    <ChevronLeft aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="media-image-nav-button"
                    data-testid="media-next-image"
                    aria-label={isEn ? "Next image" : "Ảnh tiếp theo"}
                    disabled={imageIndex === postImages.length - 1}
                    onClick={() => navigatePostImage(1)}
                  >
                    <ChevronRight aria-hidden="true" />
                  </Button>
                </div>
              )}
            </div>
          )}
          {activePreview && failed === activePreview.url && (
            <p className="media-error" role="status">
              {isEn
                ? "This video format cannot be played in this browser. Try MP4 or WebM."
                : "Trình duyệt không phát được định dạng video này. Hãy thử MP4 hoặc WebM."}
            </p>
          )}
          {activePreview && (activePreview.postId || sourcePageId || sourceAuthor) && (
            <div className="media-source-links">
              {activePreview.postId && (
                <Button asChild variant="outline">
                  <Link
                    href={`/post/${encodeURIComponent(activePreview.postId)}`}
                    data-testid="media-source-post"
                    onNavigate={() => setPreview(null)}
                  >
                    {isEn ? "View post" : "Xem bài viết"}
                  </Link>
                </Button>
              )}
              {sourcePageId ? (
                <Button asChild variant="outline">
                  <Link
                    href={`/pages/${encodeURIComponent(sourcePageId)}`}
                    data-testid="media-source-fanpage"
                    onNavigate={() => setPreview(null)}
                  >
                    {isEn ? `View ${sourceFanpageName}` : `Xem ${sourceFanpageName}`}
                  </Link>
                </Button>
              ) : sourceAuthor ? (
                <Button asChild variant="outline">
                  <Link
                    href={`/profile/${encodeURIComponent(sourceAuthor.id)}`}
                    onNavigate={() => setPreview(null)}
                  >
                    {isEn ? `View ${sourceAuthor.name}` : `Xem ${sourceAuthor.name}`}
                  </Link>
                </Button>
              ) : null}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
