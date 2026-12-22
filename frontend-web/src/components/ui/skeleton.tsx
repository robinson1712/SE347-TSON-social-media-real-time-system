import type * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Warm-tinted editorial loading placeholder with reduced-motion respect.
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
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Full-page application shell skeleton (topbar + spinner + sidebar + feed)
 * shown during session restore / profile hydration on F5 refresh.
 * Deliberately omits id="mainContent" so hydration-ready checks wait for the live shell.
 */
export function AppShellSkeleton({
  label = "Đang tải giao diện…",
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

      <div className="social-shell flex-1">
        <aside className="social-left-rail gap-2">
          <Skeleton className="h-9 w-9 rounded-xl" />
          <Skeleton className="h-9 w-9 rounded-xl" />
          <Skeleton className="h-9 w-9 rounded-xl" />
          <Skeleton className="h-9 w-9 rounded-xl" />
        </aside>

        <main className="social-center-col feed-column space-y-4 min-w-0 py-4">
          <div className="bento-shell">
            <div className="bento-core p-4 flex items-center gap-3">
              <Skeleton className="h-10 w-10 rounded-full shrink-0" />
              <Skeleton className="h-10 flex-1 rounded-full" />
              <Skeleton className="h-9 w-24 rounded-full shrink-0" />
            </div>
          </div>
          <PostCardSkeleton count={3} />
        </main>
      </div>
    </div>
  );
}
