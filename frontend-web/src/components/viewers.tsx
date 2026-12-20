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
import type { Attachment } from "@/lib/types";
import { SecureImage, SecureVideo } from "./secure-media";
export function MediaGrid({ items }: { items: Attachment[] }) {
  const { setPreview } = useSocial();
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
          aria-label={`Open ${media.name}`}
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
  const { preview, setPreview, previewFocus, posts, people, pageContacts } = useSocial();
  const [failed, setFailed] = useState<string | null>(null);
  const sourcePost = preview?.postId
    ? posts.find((post) => post.id === preview.postId)
    : undefined;
  // Never resolve or link the manager's personal profile for Fanpage-authored post media.
  const sourcePageId = preview?.pageId || sourcePost?.pageId || "";
  const sourceFanpageName = sourcePageId
    ? (pageContacts?.[sourcePageId]?.name || "Fanpage")
    : "";
  const sourceAuthor = sourcePageId
    ? undefined
    : sourcePost
      ? (preview?.author ?? people.find((person) => person.id === sourcePost.authorId))
      : preview?.author;
  const postImages =
    preview?.type === "image" && sourcePost
      ? (sourcePost.media ?? [])
          .map((media, index) => ({ media, index }))
          .filter(({ media }) => media.type === "image")
      : [];
  const imageIndex = postImages.findIndex(
    ({ media }) => media.url === preview?.url,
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
      layoutId: preview?.layoutId?.startsWith("grid-media-")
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
              {preview?.type === "video"
                ? "Video attachment"
                : "Image attachment"}
            </DialogTitle>
            <DialogDescription>{preview?.name}</DialogDescription>
          </DialogHeader>
          {preview && (
            <div
              className="attachment-viewer"
              data-testid="media-preview-frame"
            >
              <AnimatePresence initial={false} mode="wait">
                <motion.div
                  key={preview.url}
                  layoutId={preview.layoutId}
                  className="attachment-viewer-media"
                >
                  {preview.type === "video" ? (
                    <VideoPreview
                      media={preview}
                      onError={() => setFailed(preview.url)}
                    />
                  ) : (
                    <SecureImage src={preview.url} alt={preview.name} />
                  )}
                </motion.div>
              </AnimatePresence>
              {postImages.length > 1 && imageIndex >= 0 && (
                <div
                  className="media-image-navigation"
                  aria-label="Images in this post"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="media-image-nav-button"
                    data-testid="media-previous-image"
                    aria-label="Previous image"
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
                    aria-label="Next image"
                    disabled={imageIndex === postImages.length - 1}
                    onClick={() => navigatePostImage(1)}
                  >
                    <ChevronRight aria-hidden="true" />
                  </Button>
                </div>
              )}
            </div>
          )}
          {preview && failed === preview.url && (
            <p className="media-error" role="status">
              This video format cannot be played in this browser. Try MP4 or
              WebM.
            </p>
          )}
          {preview && (preview.postId || sourcePageId || sourceAuthor) && (
            <div className="media-source-links">
              {preview.postId && (
                <Button asChild variant="outline">
                  <Link
                    href={`/post/${encodeURIComponent(preview.postId)}`}
                    data-testid="media-source-post"
                    onNavigate={() => setPreview(null)}
                  >
                    View post
                  </Link>
                </Button>
              )}
              {sourcePageId ? (
                <span className="inline-flex items-center rounded-md border border-border px-3 py-1.5 text-sm font-medium" data-testid="media-source-fanpage">
                  {sourceFanpageName}
                </span>
              ) : sourceAuthor ? (
                <Button asChild variant="outline">
                  <Link
                    href={`/profile/${encodeURIComponent(sourceAuthor.id)}`}
                    onNavigate={() => setPreview(null)}
                  >
                    View {sourceAuthor.name}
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
