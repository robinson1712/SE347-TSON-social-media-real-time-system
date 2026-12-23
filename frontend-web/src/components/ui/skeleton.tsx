import type * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Warm-tinted editorial loading placeholder matching VibeSocial's
 * limestone/noir surface tokens with reduced-motion respect.
 */
export function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      data-slot="skeleton"
      className={cn(
        "animate-pulse motion-reduce:animate-none rounded-lg bg-[var(--surface-subtle)] border border-[var(--border-subtle)]/70",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Editorial post-card loading placeholders matching Bento PostCard proportions.
 */
export function PostCardSkeleton({ count = 2 }: { count?: number }) {
  const safeCount = Math.max(1, Math.min(8, Math.floor(count)));
  return (
    <div
      data-testid="post-card-skeleton"
      aria-hidden="true"
      className="flex flex-col gap-4 min-w-0"
    >
      {Array.from({ length: safeCount }, (_, index) => (
        <div key={index} className="bento-shell">
          <div className="bento-core p-5 space-y-4">
            <div className="flex items-center gap-3">
              <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
              <div className="flex-1 space-y-2 min-w-0">
                <Skeleton className="h-3.5 w-36 rounded-md" />
                <Skeleton className="h-3 w-24 rounded-md" />
              </div>
              <Skeleton className="h-6 w-16 rounded-full shrink-0" />
            </div>

            <div className="space-y-2.5">
              <Skeleton className="h-3.5 w-full rounded-md" />
              <Skeleton className="h-3.5 w-11/12 rounded-md" />
              <Skeleton className="h-3.5 w-2/3 rounded-md" />
            </div>

            {index % 2 === 0 && (
              <Skeleton className="aspect-[16/10] w-full rounded-2xl" />
            )}

            <div
              className="flex items-center gap-2.5 pt-3 border-t"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <Skeleton className="h-7 w-16 rounded-full" />
              <Skeleton className="h-7 w-20 rounded-full" />
              <Skeleton className="h-7 w-14 rounded-full ml-auto" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Editorial place-card grid loading placeholders matching PlaceDiscovery cards.
 */
export function PlaceCardSkeleton({ count = 4 }: { count?: number }) {
  const safeCount = Math.max(1, Math.min(12, Math.floor(count)));
  return (
    <div
      data-testid="place-card-skeleton"
      aria-hidden="true"
      className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0"
    >
      {Array.from({ length: safeCount }, (_, index) => (
        <div key={index} className="bento-shell">
          <div className="bento-core overflow-hidden flex flex-col h-full min-w-0">
            <Skeleton className="h-36 w-full rounded-none border-0 border-b" />
            <div
              className="px-4 py-3 flex items-center justify-between gap-2 border-b"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <div className="flex items-center gap-2">
                <Skeleton className="h-8 w-8 rounded-xl shrink-0" />
                <Skeleton className="h-5 w-24 rounded-full" />
              </div>
              <Skeleton className="h-6 w-16 rounded-full shrink-0" />
            </div>
            <div className="p-4 flex flex-col gap-3 flex-1">
              <div className="flex flex-wrap gap-1.5">
                <Skeleton className="h-5 w-20 rounded-full" />
                <Skeleton className="h-5 w-16 rounded-full" />
              </div>
              <Skeleton className="h-5 w-3/4 rounded-md" />
              <Skeleton className="h-3.5 w-full rounded-md" />
              <div
                className="flex items-center justify-between gap-2 pt-3 mt-auto border-t"
                style={{ borderColor: "var(--border-subtle)" }}
              >
                <Skeleton className="h-8 w-28 rounded-full" />
                <Skeleton className="h-8 w-20 rounded-full" />
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Editorial profile hero skeleton matching ProfileScreen cover + overlapping avatar layout.
 */
export function ProfileHeaderSkeleton() {
  return (
    <div
      data-testid="profile-header-skeleton"
      aria-hidden="true"
      className="bento-shell"
    >
      <div className="bento-core overflow-hidden">
        <Skeleton className="h-[180px] w-full rounded-none border-0" />
        <div className="px-4 sm:px-6 pb-5 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="relative z-10 -mt-11">
              <div
                className="h-[88px] w-[88px] rounded-full border-4 overflow-hidden"
                style={{
                  borderColor: "var(--surface-solid)",
                  backgroundColor: "var(--surface-solid)",
                }}
              >
                <Skeleton className="h-full w-full rounded-full border-0" />
              </div>
            </div>
            <Skeleton className="h-9 w-28 rounded-full" />
          </div>

          <div className="space-y-2">
            <Skeleton className="h-6 w-48 rounded-md" />
            <Skeleton className="h-3.5 w-28 rounded-md" />
          </div>

          <div className="space-y-2">
            <Skeleton className="h-3.5 w-5/6 rounded-md" />
            <Skeleton className="h-3.5 w-3/5 rounded-md" />
          </div>

          <div className="flex flex-wrap gap-5 pt-1">
            <Skeleton className="h-3.5 w-20 rounded-md" />
            <Skeleton className="h-3.5 w-24 rounded-md" />
            <Skeleton className="h-3.5 w-16 rounded-md" />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Editorial place-detail page skeleton matching overview card, attributes, map, and reviews.
 */
export function PlaceDetailSkeleton() {
  return (
    <div
      data-testid="place-detail-skeleton"
      aria-hidden="true"
      className="space-y-5 pb-8 min-w-0"
    >
      <section className="bento-shell">
        <div className="bento-core overflow-hidden">
          <Skeleton className="h-52 sm:h-64 w-full rounded-none border-0 border-b" />
          <div className="p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex flex-col gap-3 flex-1 min-w-0">
                <Skeleton className="h-9 w-2/3 max-w-md rounded-lg" />
                <div className="flex flex-wrap items-center gap-2">
                  <Skeleton className="h-6 w-24 rounded-full" />
                  <Skeleton className="h-6 w-28 rounded-full" />
                  <Skeleton className="h-6 w-20 rounded-full" />
                </div>
              </div>
              <Skeleton className="h-12 w-40 rounded-2xl shrink-0" />
            </div>
          </div>
        </div>
      </section>

      <section className="bento-shell">
        <div className="bento-core p-5 space-y-3.5">
          <div className="space-y-1.5">
            <Skeleton className="h-5 w-44 rounded-md" />
            <Skeleton className="h-3.5 w-64 rounded-md" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div
              className="rounded-2xl border p-4 space-y-3"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <Skeleton className="h-4 w-24 rounded-md" />
              <Skeleton className="h-4 w-full rounded-md" />
              <Skeleton className="h-4 w-5/6 rounded-md" />
            </div>
            <div
              className="rounded-2xl border p-4 space-y-3"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <Skeleton className="h-4 w-24 rounded-md" />
              <Skeleton className="h-4 w-4/5 rounded-md" />
            </div>
          </div>
        </div>
      </section>

      <section className="bento-shell">
        <div className="bento-core p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-2 flex-1 min-w-0">
              <Skeleton className="h-5 w-24 rounded-md" />
              <Skeleton className="h-4 w-3/4 max-w-md rounded-md" />
            </div>
            <div className="flex gap-2">
              <Skeleton className="h-8 w-32 rounded-full" />
              <Skeleton className="h-8 w-24 rounded-full" />
            </div>
          </div>
          <Skeleton className="h-56 w-full rounded-2xl" />
        </div>
      </section>

      <PostCardSkeleton count={2} />
    </div>
  );
}

/**
 * Full-page application shell skeleton (topbar + left sidebar + main feed)
 * replacing blank boot/session-restore text.
 */
export function AppShellSkeleton({
  label = "Đang khôi phục phiên…",
}: {
  label?: string;
} = {}) {
  return (
    <div
      data-testid="app-shell-skeleton"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={label}
      className="min-h-[100dvh] flex flex-col"
      style={{ backgroundColor: "var(--surface-canvas)" }}
    >
      <span className="sr-only">{label}</span>

      {/* Topbar */}
      <header className="pill-dock sticky top-0 z-30 h-14 px-4 lg:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <span
            data-testid="app-shell-spinner"
            aria-hidden="true"
            className="h-5 w-5 rounded-full border-2 border-[var(--border-strong)] border-t-[var(--accent)] animate-spin motion-reduce:animate-none shrink-0"
          />
          <Skeleton className="h-4 w-24 rounded-md" />
        </div>
        <Skeleton className="hidden sm:block h-9 w-full max-w-sm rounded-full" />
        <div className="flex items-center gap-2.5">
          <Skeleton className="h-8 w-8 rounded-full" />
          <Skeleton className="h-9 w-9 rounded-full" />
        </div>
      </header>

      {/* Sidebar + Main Feed */}
      <div className="social-shell flex-1">
        <aside className="social-left-rail gap-2">
          <Skeleton className="h-9 w-full rounded-lg" />
          <Skeleton className="h-9 w-11/12 rounded-lg" />
          <Skeleton className="h-9 w-4/5 rounded-lg" />
          <Skeleton className="h-9 w-10/12 rounded-lg" />
          <div
            className="my-2 border-t"
            style={{ borderColor: "var(--border-subtle)" }}
          />
          <Skeleton className="h-9 w-9/12 rounded-lg" />
          <Skeleton className="h-9 w-3/4 rounded-lg" />
        </aside>

        <main className="spatial-workbench" data-split="true">
          <div className="space-y-4 min-w-0">
            <div className="bento-shell">
              <div className="bento-core p-4 flex items-center gap-3">
                <Skeleton className="h-10 w-10 rounded-full shrink-0" />
                <Skeleton className="h-10 flex-1 rounded-full" />
                <Skeleton className="h-9 w-24 rounded-full shrink-0" />
              </div>
            </div>
            <PostCardSkeleton count={3} />
          </div>

          <aside className="hidden lg:flex flex-col gap-4 min-w-0">
            <div className="bento-shell">
              <div className="bento-core p-4 space-y-3">
                <Skeleton className="h-4 w-32 rounded-md" />
                <Skeleton className="h-40 w-full rounded-xl" />
                <Skeleton className="h-3.5 w-3/4 rounded-md" />
              </div>
            </div>
            <div className="bento-shell">
              <div className="bento-core p-4 space-y-2.5">
                <Skeleton className="h-4 w-28 rounded-md" />
                <Skeleton className="h-10 w-full rounded-xl" />
                <Skeleton className="h-10 w-full rounded-xl" />
              </div>
            </div>
          </aside>
        </main>
      </div>
    </div>
  );
}
