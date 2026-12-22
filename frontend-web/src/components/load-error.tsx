"use client";

import { Loader2 } from "lucide-react";
import { Button } from "./ui/button";

/** Inline "could not load" notice with a Retry button for one region of a screen. */
export function LoadError({
  message,
  hint,
  retryLabel = "Thử lại",
  retryingLabel = "Đang thử lại…",
  retrying,
  onRetry,
  testId,
}: {
  message: string;
  hint?: string;
  retryLabel?: string;
  retryingLabel?: string;
  retrying?: boolean;
  onRetry: () => void;
  testId: string;
}) {
  return (
    <div
      role="alert"
      data-testid={testId}
      className="rounded-2xl border border-destructive/25 bg-destructive/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="min-w-0 text-sm">
        <p className="m-0 font-medium">{message}</p>
        {hint && <p className="m-0 mt-0.5 text-xs opacity-80">{hint}</p>}
      </div>
      <Button
        type="button"
        data-testid={`${testId}-retry`}
        className="secondary-btn h-auto rounded-full"
        aria-busy={retrying}
        disabled={retrying}
        onClick={onRetry}
      >
        {retrying && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
        <span>{retrying ? retryingLabel : retryLabel}</span>
      </Button>
    </div>
  );
}
