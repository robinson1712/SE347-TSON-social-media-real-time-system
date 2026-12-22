"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, MapPin } from "lucide-react";
import { api, ApiError, SessionChangedError } from "@/lib/api-client";
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from "@/lib/i18n";
import {
  businessStatusLabel,
  categoryDisplayName,
  parsePlacePage,
  type PlaceDetail,
} from "@/lib/place-contract";
import { sanitizeUiError } from "@/lib/ui-error";
import { parseProposalList, type ProposalView } from "@/lib/proposal-contract";
import {
  canPostToTarget,
  loadRecentPendingProposals,
  syncRecentPendingProposals,
  type PlaceTarget,
  type PostType,
} from "@/lib/place-post-contract";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const SEARCH_DEBOUNCE_MS = 250;
const SEARCH_PAGE_SIZE = 20;

type RequestFn = (path: string, options?: { signal?: AbortSignal }) => Promise<unknown>;

type ProposalsLoadState =
  | { scope: string; status: "ready"; items: ProposalView[]; error: "" }
  | { scope: string; status: "fallback"; items: ProposalView[]; error: string };

/** Live `GET /api/places` search used by the SHARE/REVIEW target picker (FR-08). */
export async function searchPlaces(query: string, request: RequestFn, signal?: AbortSignal): Promise<PlaceDetail[]> {
  const term = query.trim();
  // Browsing (empty query) must not send `q=`, which some gateways treat as a literal filter.
  const search = term ? `q=${encodeURIComponent(term)}&` : "";
  const path = `/api/places?${search}page=0&size=${SEARCH_PAGE_SIZE}`;
  const raw = await request(path, signal ? { signal } : {});
  const parsed = parsePlacePage(raw);
  if (!parsed) throw new ApiError("Dữ liệu địa điểm từ máy chủ không hợp lệ.", 0);
  return parsed.content;
}

/** Live `GET /api/place-proposals/me?status=PENDING` loader for the caller's own pending proposals. */
export async function loadMyPendingProposals(
  request: RequestFn,
  signal?: AbortSignal,
): Promise<ProposalView[]> {
  const path = `/api/place-proposals/me?status=PENDING&page=0&size=${SEARCH_PAGE_SIZE}`;
  const raw = await request(path, signal ? { signal } : {});
  const parsed = parseProposalList(raw);
  if (!parsed) throw new ApiError("Dữ liệu đề xuất từ máy chủ không hợp lệ.", 0);
  return parsed.filter(item => item.status === "PENDING");
}

function targetId(target: PlaceTarget | null): string | null {
  if (!target) return null;
  return target.kind === "place" ? target.place.id : target.proposal.id;
}

export function PlaceTargetPicker({
  open,
  onOpenChange,
  postType,
  selected,
  accountId,
  onSelect,
  locale,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  postType: PostType;
  selected: PlaceTarget | null;
  accountId?: string;
  onSelect: (target: PlaceTarget) => void;
  locale?: Locale;
}) {
  const safeLoc: Locale = typeof normalizeLocale === "function" ? normalizeLocale(locale) : DEFAULT_LOCALE;
  const isEn = safeLoc === "en";
  const [tab, setTab] = useState<"place" | "proposal">("place");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PlaceDetail[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [openCycle, setOpenCycle] = useState(0);
  const [liveProposalsState, setLiveProposalsState] = useState<ProposalsLoadState | null>(null);
  const searchSeq = useRef(0);
  const proposalsSeq = useRef(0);
  const safeLocRef = useRef(safeLoc);
  useEffect(() => {
    safeLocRef.current = safeLoc;
  }, [safeLoc]);
  const selectedId = targetId(selected);

  const sessionStore = useMemo<Storage | undefined>(() => {
    try {
      return typeof window === "undefined" ? undefined : window.sessionStorage;
    } catch {
      return undefined;
    }
  }, []);

  const proposalScope = open && accountId ? `${accountId}:${openCycle}` : "";
  const cachedPendingProposals = useMemo<ProposalView[]>(
    () => (open && accountId ? loadRecentPendingProposals(accountId, sessionStore) : []),
    [open, accountId, sessionStore],
  );

  // Reconcile the caller's own PENDING proposals against live backend whenever the picker opens.
  useEffect(() => {
    if (!open || !accountId || !proposalScope) {
      return;
    }
    const seq = ++proposalsSeq.current;
    const controller = typeof AbortController === "function" ? new AbortController() : null;

    void loadMyPendingProposals((path, options) => api.request(path, options), controller?.signal)
      .then(liveProposals => {
        if (seq !== proposalsSeq.current) return;
        syncRecentPendingProposals(accountId, liveProposals, sessionStore);
        setLiveProposalsState({
          scope: proposalScope,
          status: "ready",
          items: liveProposals,
          error: "",
        });
      })
      .catch(error => {
        if (seq !== proposalsSeq.current) return;
        if (error instanceof SessionChangedError || (error instanceof Error && error.name === "AbortError")) return;
        // Fall back gracefully to session cache when live backend is temporarily unavailable.
        const fallback = loadRecentPendingProposals(accountId, sessionStore);
        const currentLocale = safeLocRef.current;
        const message =
          error instanceof ApiError && (error.status === 404 || error.status === 501)
            ? ""
            : sanitizeUiError(
                error,
                currentLocale === "en"
                  ? "Could not refresh your pending proposals."
                  : "Không thể cập nhật danh sách đề xuất của bạn.",
                currentLocale,
              );
        setLiveProposalsState({
          scope: proposalScope,
          status: "fallback",
          items: fallback,
          error: message,
        });
      });

    return () => {
      controller?.abort();
    };
  }, [open, accountId, proposalScope, sessionStore]);

  const scopedProposals =
    liveProposalsState && liveProposalsState.scope === proposalScope ? liveProposalsState : null;
  const proposalsLoaded = scopedProposals !== null;
  const proposalsLoading = Boolean(open && accountId && !proposalsLoaded);
  const myPendingProposals = scopedProposals ? scopedProposals.items : cachedPendingProposals;
  const proposalError = scopedProposals ? scopedProposals.error : "";

  const showMyProposalsTab = Boolean(
    accountId && (myPendingProposals.length > 0 || selected?.kind === "proposal"),
  );
  const activeTab: "place" | "proposal" =
    tab === "proposal" && showMyProposalsTab ? "proposal" : "place";

  useEffect(() => {
    if (!open || activeTab !== "place") return;
    const seq = ++searchSeq.current;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = setTimeout(() => {
      setSearching(true);
      setSearchError("");
      void searchPlaces(query, (path, options) => api.request(path, options), controller?.signal)
        .then(places => {
          if (seq !== searchSeq.current) return;
          setResults(places);
        })
        .catch(error => {
          if (seq !== searchSeq.current) return;
          if (error instanceof SessionChangedError || (error instanceof Error && error.name === "AbortError")) return;
          setResults([]);
          const currentLocale = safeLocRef.current;
          setSearchError(
            sanitizeUiError(
              error,
              currentLocale === "en"
                ? "Could not load places."
                : "Không tải được danh sách địa điểm.",
              currentLocale,
            ),
          );
        })
        .finally(() => {
          if (seq === searchSeq.current) setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller?.abort();
    };
  }, [open, activeTab, query]);

  const choose = useCallback((target: PlaceTarget) => {
    onSelect(target);
    onOpenChange(false);
  }, [onSelect, onOpenChange]);

  function renderPlaceOption(place: PlaceDetail) {
    const verdict = canPostToTarget({ kind: "place", place }, postType);
    const hintId = `place-target-hint-${place.id}`;
    return (
      <li key={place.id}>
        <Button
          type="button"
          variant="ghost"
          data-place-id={place.id}
          className="w-full h-auto py-2.5 items-start justify-start whitespace-normal text-left"
          aria-current={selectedId === place.id ? "true" : undefined}
          aria-describedby={verdict.allowed ? undefined : hintId}
          disabled={!verdict.allowed}
          onClick={() => choose({ kind: "place", place })}
        >
          <span className="flex flex-col items-start gap-1 whitespace-normal min-w-0">
            <span className="inline-flex items-center gap-1.5 font-medium leading-snug">
              <MapPin size={14} aria-hidden="true" />
              {place.name}
              {selectedId === place.id && <Check size={14} aria-hidden="true" />}
            </span>
            <small className="text-muted-foreground leading-snug break-words">
              {place.location.address} · {categoryDisplayName(place.primaryCategoryId, safeLoc, place.primaryCategory?.name)} · {businessStatusLabel(place.businessStatus, safeLoc)}
            </small>
            {!verdict.allowed && (
              <small id={hintId} className="text-destructive">
                {verdict.reason}
              </small>
            )}
          </span>
        </Button>
      </li>
    );
  }

  function renderProposalOption(proposal: ProposalView) {
    return (
      <li key={proposal.id}>
        <Button
          type="button"
          variant="ghost"
          data-proposal-id={proposal.id}
          className="w-full h-auto py-2.5 items-start justify-start whitespace-normal text-left"
          aria-current={selectedId === proposal.id ? "true" : undefined}
          onClick={() => choose({ kind: "proposal", proposal })}
        >
          <span className="flex flex-col items-start gap-1 whitespace-normal min-w-0">
            <span className="inline-flex items-center gap-1.5 font-medium leading-snug">
              <MapPin size={14} aria-hidden="true" />
              {proposal.name}
              {selectedId === proposal.id && <Check size={14} aria-hidden="true" />}
            </span>
            <small className="text-muted-foreground leading-snug break-words">
              {categoryDisplayName(proposal.primaryCategoryId, safeLoc)} · {isEn ? "Pending review" : "Đang chờ duyệt"}
              {proposal.address ? ` · ${proposal.address}` : ""}
            </small>
          </span>
        </Button>
      </li>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setOpenCycle(c => c + 1);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent
        className="platform-dialog place-target-dialog"
        style={{ width: "min(520px, calc(100vw - 32px))", maxHeight: "calc(100dvh - 32px)", overflowY: "auto" }}
      >
        <DialogHeader>
          <DialogTitle>{isEn ? "Choose a place for your post" : "Chọn địa điểm cho bài viết"}</DialogTitle>
          <DialogDescription>
            {showMyProposalsTab
              ? isEn
                ? "Attach your share or review to an approved place or one of your own pending proposals."
                : "Gắn bài chia sẻ hoặc đánh giá với một địa điểm đã duyệt hoặc đề xuất của bạn đang chờ duyệt."
              : isEn
                ? "Search and attach your share or review to an approved place."
                : "Tìm kiếm và gắn bài chia sẻ hoặc đánh giá với một địa điểm đã duyệt."}
          </DialogDescription>
        </DialogHeader>

        {showMyProposalsTab && (
          <div role="tablist" aria-label={isEn ? "Place source" : "Nguồn địa điểm"} className="flex gap-2">
            <Button
              type="button"
              role="tab"
              id="placeTargetTabPlace"
              aria-selected={activeTab === "place"}
              variant={activeTab === "place" ? "default" : "ghost"}
              onClick={() => setTab("place")}
            >
              {isEn ? "Places" : "Địa điểm"}
            </Button>
            <Button
              type="button"
              role="tab"
              id="placeTargetTabProposal"
              aria-selected={activeTab === "proposal"}
              variant={activeTab === "proposal" ? "default" : "ghost"}
              onClick={() => setTab("proposal")}
            >
              {myPendingProposals.length > 0
                ? isEn
                  ? `My proposals (${myPendingProposals.length})`
                  : `Đề xuất của tôi (${myPendingProposals.length})`
                : isEn
                  ? "My proposals"
                  : "Đề xuất của tôi"}
            </Button>
          </div>
        )}

        {activeTab === "place" ? (
          <div className="space-y-3">
            <Input
              id="placeTargetSearch"
              type="search"
              aria-label={isEn ? "Search places" : "Tìm địa điểm"}
              placeholder={isEn ? "Search by name or address…" : "Tìm theo tên hoặc địa chỉ…"}
              autoComplete="off"
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
            <p id="placeTargetStatus" className="text-sm text-muted-foreground" role="status">
              {searching
                ? isEn ? "Searching places…" : "Đang tìm địa điểm…"
                : results.length
                  ? isEn ? `${results.length} places` : `${results.length} địa điểm`
                  : isEn ? "No matching places yet." : "Chưa có địa điểm nào khớp."}
            </p>
            {searchError && (
              <p role="alert" className="text-sm text-destructive">
                {searchError}
              </p>
            )}
            <ul id="placeTargetResults" className="space-y-1" aria-busy={searching}>
              {results.map(renderPlaceOption)}
            </ul>
            {proposalsLoaded && myPendingProposals.length === 0 && (
              <p className="text-xs text-muted-foreground m-0 pt-1">
                {isEn ? "Can't find your spot? " : "Chưa thấy địa điểm bạn cần? "}
                <Link
                  href="/proposals"
                  onClick={() => onOpenChange(false)}
                  className="font-semibold hover:underline"
                  style={{ color: "var(--accent-ink)" }}
                >
                  {isEn ? "Propose a new place" : "Đề xuất địa điểm mới"}
                </Link>
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground m-0">
              {isEn
                ? "Select one of your pending proposals below. Your post will publish automatically once the place is approved."
                : "Chọn một đề xuất đang chờ duyệt của bạn bên dưới. Bài viết sẽ tự động hiển thị công khai sau khi địa điểm được duyệt."}
            </p>
            {proposalsLoading && myPendingProposals.length === 0 && (
              <p className="text-sm text-muted-foreground" role="status">
                {isEn ? "Loading your proposals…" : "Đang tải đề xuất của bạn…"}
              </p>
            )}
            {proposalError && (
              <p role="alert" className="text-sm text-destructive">
                {proposalError}
              </p>
            )}
            {myPendingProposals.length > 0 ? (
              <ul id="proposalTargetRecent" className="space-y-1" aria-busy={proposalsLoading}>
                {myPendingProposals.map(renderProposalOption)}
              </ul>
            ) : (
              !proposalsLoading && (
                <p className="text-sm text-muted-foreground">
                  {isEn
                    ? "You currently have no pending proposals."
                    : "Bạn hiện chưa có đề xuất nào đang chờ duyệt."}
                </p>
              )
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
