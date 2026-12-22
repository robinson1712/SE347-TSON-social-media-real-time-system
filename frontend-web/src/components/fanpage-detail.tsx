"use client";

import Link from "next/link";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import {
  ArrowRight,
  BadgeCheck,
  Crown,
  Flag,
  Globe,
  ImagePlus,
  Mail,
  MapPin,
  MessageSquareReply,
  Send,
  Store,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import "@/app/pages/fanpage.css";
import { Button as AntButton, Card as AntCard } from "antd";
import { Button } from "@/components/ui/button";
import { PostCardSkeleton, ProfileHeaderSkeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { PostDto } from "@/lib/backend";
import {
  createPagePost,
  followFanpage,
  getFanpage,
  getOfficialPlace,
  isFollowingFanpage,
  isManagedFanpage,
  listFanpageFollowers,
  listPagePosts,
  reportFanpage,
  unfollowFanpage,
  uploadFanpageMedia,
} from "@/lib/fanpage-api";
import {
  FANPAGE_IMAGE_TYPES,
  isSafeMediaUrl,
  mapFanpageError,
  pageInitials,
  validateFanpageImageFile,
  type FanpageDto,
  type FanpageErrorContext,
  type PageFollowerDto,
} from "@/lib/fanpage-contract";
import {
  DEFAULT_LOCALE,
  resolveLocaleTools,
  translate,
  type CopyKey,
  type Locale,
} from "@/lib/i18n";
import { categoryDisplayName, type PlaceDetail } from "@/lib/place-contract";
import { FanpageAdminsPanel } from "./fanpage-admins-panel";
import { FanpageInfoPanel } from "./fanpage-info-panel";
import { FanpagePromotionsPanel } from "./fanpage-promotions-panel";
import { FanpageVerificationPanel } from "./fanpage-verification-panel";
import { SecureImage } from "./secure-media";
import { useSocial } from "./social-provider";
import { useSystemAdminAccess } from "./system-admin-access";

type DetailTab = "posts" | "promotions" | "info" | "verification" | "admins" | "followers";
type DetailError = { cause: unknown; context: FanpageErrorContext };

function formatFanpageTimestamp(value: string | null | undefined, locale: Locale): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(locale === "en" ? "en-US" : "vi-VN");
}

function safeLocale(social: unknown): {
  locale: Locale;
  t: (key: CopyKey, params?: Record<string, string | number>) => string;
} {
  if (typeof resolveLocaleTools === "function") {
    return resolveLocaleTools(
      social as { locale?: unknown; setLocale?: (next: Locale) => void },
    );
  }
  return {
    locale: DEFAULT_LOCALE,
    t: (key, params) =>
      typeof translate === "function"
        ? translate(DEFAULT_LOCALE, key, params)
        : String(key),
  };
}

export function FanpageDetail({ id }: { id: string }) {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const selfId = social?.self?.id ?? "";

  const [page, setPage] = useState<FanpageDto | null>(null);
  const [officialPlace, setOfficialPlace] = useState<PlaceDetail | null>(null);
  const [following, setFollowing] = useState(false);
  const [isManager, setIsManager] = useState(false);
  const [posts, setPosts] = useState<PostDto[]>([]);
  const [followers, setFollowers] = useState<PageFollowerDto[]>([]);
  const [activeTab, setActiveTab] = useState<DetailTab>("posts");
  const [loading, setLoading] = useState(true);
  const [errorCause, setErrorCause] = useState<DetailError | null>(null);
  const [followPending, setFollowPending] = useState(false);
  const [postContent, setPostContent] = useState("");
  const [postPrivacy] = useState<"PUBLIC" | "FRIENDS">("PUBLIC");
  const [postMediaUrls, setPostMediaUrls] = useState<string[]>([]);
  const [postPending, setPostPending] = useState(false);
  const [postError, setPostError] = useState("");
  // Keep slots 0..14 intact for unit test harnesses; append new state below.
  const [followErrorCause, setFollowErrorCause] = useState<DetailError | null>(null);
  const [followNonce, setFollowNonce] = useState(0);
  const [followerPage, setFollowerPage] = useState(0);
  const [hasMoreFollowers, setHasMoreFollowers] = useState(false);
  const [loadingMoreFollowers, setLoadingMoreFollowers] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<
    "SPAM" | "HARASSMENT" | "HATE_SPEECH" | "NUDITY" | "VIOLENCE" | "MISINFORMATION" | "OTHER"
  >("MISINFORMATION");
  const [reportNote, setReportNote] = useState("");
  const [reportPending, setReportPending] = useState(false);
  const [reportStatus, setReportStatus] = useState<"" | "sent" | "error">("");
  const [reportErrorText, setReportErrorText] = useState("");
  const systemAdmin = useSystemAdminAccess();
  const ensureProfiles = social?.ensureProfiles;

  useEffect(() => {
    let alive = true;
    void (async () => {
      await Promise.resolve();
      if (!alive) return;
      setLoading(true);
      setErrorCause(null);
      try {
        const loadedPage = await getFanpage(id);
        if (!alive) return;
        setPage(loadedPage);

        const [followRes, managedRes, postsRes, followersRes, placeRes] =
          await Promise.allSettled([
            isFollowingFanpage(loadedPage.id),
            isManagedFanpage(loadedPage.id),
            listPagePosts(loadedPage.id, 0, 20),
            listFanpageFollowers(loadedPage.id, 0, 50),
            loadedPage.verified && loadedPage.officialPlaceId?.trim()
              ? getOfficialPlace(loadedPage.officialPlaceId.trim())
              : Promise.resolve(null),
          ]);

        if (!alive) return;
        if (followRes.status === "fulfilled") setFollowing(followRes.value);
        if (managedRes.status === "fulfilled") setIsManager(managedRes.value);
        if (postsRes.status === "fulfilled") setPosts(postsRes.value.content ?? []);
        if (followersRes.status === "fulfilled") {
          const list = followersRes.value.content ?? [];
          setFollowers(list);
          setFollowerPage(0);
          setHasMoreFollowers(followersRes.value.last === false);
          if (list.length > 0 && typeof ensureProfiles === "function") {
            void ensureProfiles(list.map((f) => f.userId)).catch(() => {});
          }
        }
        if (placeRes.status === "fulfilled") setOfficialPlace(placeRes.value);
      } catch (cause) {
        if (alive) setErrorCause({ cause, context: "general" });
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [id, ensureProfiles]);

  const error = errorCause
    ? mapFanpageError(errorCause.cause, errorCause.context, locale)
    : "";
  const followError = followErrorCause
    ? mapFanpageError(followErrorCause.cause, followErrorCause.context, locale)
    : "";

  if (loading) {
    return (
      <div
        role="status"
        aria-label={t("fanpage.loading")}
        className="flex flex-col gap-5 min-w-0 pb-8"
      >
        <ProfileHeaderSkeleton />
        <PostCardSkeleton count={2} />
      </div>
    );
  }

  if (error || !page) {
    return (
      <div role="alert" className="fanpage-alert fanpage-wrap">
        {error || t("fanpage.notFound")}
      </div>
    );
  }

  const isOwner = Boolean(selfId) && page.ownerId === selfId;
  const canPost = isOwner || isManager;
  const isOfficial = Boolean(page.verified && page.officialPlaceId?.trim());

  async function handleToggleFollow() {
    if (!page || followPending) return;
    setFollowPending(true);
    setFollowErrorCause(null);
    try {
      if (following) {
        await unfollowFanpage(page.id);
        setFollowing(false);
        setPage((prev) =>
          prev
            ? { ...prev, followerCount: Math.max(0, prev.followerCount - 1) }
            : prev,
        );
        setFollowers((prev) => prev.filter((item) => item.userId !== selfId));
      } else {
        const created = await followFanpage(page.id);
        setFollowing(true);
        setPage((prev) =>
          prev ? { ...prev, followerCount: prev.followerCount + 1 } : prev,
        );
        setFollowers((prev) => [
          created,
          ...prev.filter((item) => item.userId !== created.userId),
        ]);
      }
      setFollowNonce((n) => n + 1);
    } catch (cause) {
      setFollowErrorCause({
        cause,
        context: following ? "unfollow_fanpage" : "follow_fanpage",
      });
    } finally {
      setFollowPending(false);
    }
  }

  async function handleLoadMoreFollowers() {
    if (!page || loadingMoreFollowers || !hasMoreFollowers) return;
    const nextPage = followerPage + 1;
    setLoadingMoreFollowers(true);
    try {
      const res = await listFanpageFollowers(page.id, nextPage, 50);
      const added = res.content ?? [];
      setFollowers((prev) => {
        const seen = new Set(prev.map((item) => item.userId));
        return [...prev, ...added.filter((item) => !seen.has(item.userId))];
      });
      setFollowerPage(nextPage);
      setHasMoreFollowers(res.last === false);
      if (added.length > 0 && typeof ensureProfiles === "function") {
        void ensureProfiles(added.map((f) => f.userId)).catch(() => {});
      }
    } catch {
      // Keep current follower list intact on transient pagination error.
    } finally {
      setLoadingMoreFollowers(false);
    }
  }

  async function handleReportFanpage(event: FormEvent) {
    event.preventDefault();
    if (!page || reportPending) return;
    setReportPending(true);
    setReportStatus("");
    setReportErrorText("");
    try {
      await reportFanpage(page.id, reportReason, reportNote);
      setReportStatus("sent");
      setReportOpen(false);
      setReportNote("");
    } catch (cause) {
      setReportStatus("error");
      setReportErrorText(mapFanpageError(cause, "general", locale));
    } finally {
      setReportPending(false);
    }
  }

  async function handlePostImageSelect(event: ChangeEvent<HTMLInputElement>) {
    setPostError("");
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const validation = validateFanpageImageFile(file, locale);
    if (validation) {
      setPostError(validation);
      return;
    }
    setPostPending(true);
    try {
      const uploaded = await uploadFanpageMedia(file, "PAGE");
      setPostMediaUrls((prev) => [...prev, uploaded.url]);
    } catch (cause) {
      setPostError(mapFanpageError(cause, "upload_media", locale));
    } finally {
      setPostPending(false);
    }
  }

  async function handleCreatePost(event: FormEvent) {
    event.preventDefault();
    if (!page) return;
    setPostError("");
    const trimmed = postContent.trim();
    if (!trimmed) {
      setPostError(
        locale === "en"
          ? "Post content cannot be empty."
          : "Nội dung bài viết không được để trống.",
      );
      return;
    }
    setPostPending(true);
    try {
      const created = await createPagePost({
        pageId: page.id,
        content: trimmed,
        privacy: postPrivacy,
        mediaUrls: postMediaUrls,
      });
      setPosts((prev) => [created, ...prev]);
      setPostContent("");
      setPostMediaUrls([]);
    } catch (cause) {
      setPostError(mapFanpageError(cause, "create_post", locale));
    } finally {
      setPostPending(false);
    }
  }

  const publicTabs: { id: DetailTab; label: string }[] = [
    { id: "posts", label: t("fanpage.tabPosts") },
    { id: "promotions", label: t("fanpage.tabPromotions") },
    { id: "info", label: t("fanpage.tabInfo") },
    { id: "followers", label: t("fanpage.tabFollowers") },
  ];
  const isSystemAdmin = Boolean(systemAdmin?.authorized);
  const managementTabs: { id: DetailTab; label: string }[] = canPost
    ? [
        { id: "verification", label: t("fanpage.tabVerification") },
        { id: "admins", label: t("fanpage.tabAdmins") },
      ]
    : isSystemAdmin
      ? [{ id: "admins", label: t("fanpage.tabAdmins") }]
      : [];
  const tabs: { id: DetailTab; label: string }[] = [...publicTabs, ...managementTabs];
  const effectiveTab: DetailTab = tabs.some((tab) => tab.id === activeTab) ? activeTab : "posts";

  const peopleById = new Map<string, string>();
  const knownPeople = Array.isArray(social?.people) ? social.people : [];
  for (const person of knownPeople) {
    if (person?.id && person?.name) peopleById.set(person.id, person.name);
  }
  if (social?.self?.id && social?.self?.name) {
    peopleById.set(social.self.id, social.self.name);
  }

  function resolveFollowerName(userId: string): { display: string; initials: string; handle: string } {
    const found = peopleById.get(userId);
    const shortId = userId.length > 8 ? userId.slice(0, 8) : userId;
    if (found) {
      const parts = found.trim().split(/\s+/).filter(Boolean);
      const init =
        parts.length >= 2
          ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
          : (found.trim().slice(0, 2) || "VS").toUpperCase();
      return { display: found, initials: init, handle: `@${shortId}` };
    }
    return {
      display: locale === "en" ? `Member #${shortId}` : `Thành viên #${shortId}`,
      initials: "VS",
      handle: `@${shortId}`,
    };
  }

  const initials =
    typeof pageInitials === "function"
      ? pageInitials(page.name)
      : page.name.trim().slice(0, 2).toUpperCase() || "FP";

  return (
    <div className="flex flex-col gap-5 min-w-0 pb-8">
      {/* Hero Card with Cover Banner + Overlapping Avatar */}
      <AntCard styles={{ body: { padding: 0 } }} className="overflow-hidden">
        <div
          className="relative h-36 sm:h-44 w-full overflow-hidden border-b"
          style={{
            background: "linear-gradient(135deg, var(--surface-tray), var(--accent-soft))",
            borderColor: "var(--border-subtle)",
          }}
        >
          {isSafeMediaUrl(page.coverUrl) ? (
            <SecureImage
              src={page.coverUrl}
              alt={page.name}
              className="w-full h-full object-cover block"
            />
          ) : (
            <svg
              aria-hidden="true"
              viewBox="0 0 880 176"
              preserveAspectRatio="xMidYMid slice"
              className="absolute inset-0 w-full h-full opacity-30 pointer-events-none"
            >
              <path d="M0 132 Q 240 84, 460 116 T 880 72" fill="none" stroke="var(--accent)" strokeWidth="1.25" />
              <circle cx="710" cy="52" r="24" fill="none" stroke="var(--accent)" strokeWidth="1" opacity="0.6" />
            </svg>
          )}
        </div>

        <section className="px-5 sm:px-6 pb-5 pt-0 flex flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-4 min-w-0">
            <div className="flex items-end gap-4 min-w-0">
              <div className="-mt-10 shrink-0 relative z-10">
                {isSafeMediaUrl(page.avatarUrl) ? (
                  <SecureImage
                    src={page.avatarUrl}
                    alt={page.name}
                    className="w-20 h-20 rounded-2xl object-cover shrink-0 border-4"
                    style={{ borderColor: "var(--surface-canvas)" }}
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="w-20 h-20 rounded-2xl flex items-center justify-center shrink-0 font-bold text-xl border-4"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--surface-canvas)",
                      color: "var(--accent-ink)",
                    }}
                  >
                    {initials}
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-1.5 min-w-0 pt-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    data-testid="fanpage-detail-name"
                    className="m-0 font-editorial text-xl sm:text-2xl font-semibold tracking-tight fanpage-wrap"
                    style={{ color: "var(--text-main)" }}
                  >
                    {page.name}
                  </h2>
                  {isOfficial ? (
                    <span
                      data-testid="fanpage-official-verified-badge"
                      className="fanpage-status-pill"
                      data-status="VERIFIED"
                    >
                      <BadgeCheck size={13} aria-hidden="true" />
                      <span>{t("fanpage.officialBadge")}</span>
                    </span>
                  ) : (
                    <span className="fanpage-status-pill" data-status="PENDING">
                      <Store size={12} aria-hidden="true" />
                      {t("fanpage.unverifiedBadge")}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs" style={{ color: "var(--text-sub)" }}>
                  {page.category && (
                    <span className="font-semibold">
                      {categoryDisplayName(page.category, locale)}
                    </span>
                  )}
                  <span
                    data-testid="fanpage-follower-count"
                    className="inline-flex items-center gap-1 font-semibold tabular-nums"
                  >
                    <Users size={13} aria-hidden="true" />
                    {t("fanpage.followersCount", { count: page.followerCount })}
                  </span>
                  {isOfficial && (
                    <Link
                      href={`/places/${encodeURIComponent(page.officialPlaceId!.trim())}`}
                      data-testid="fanpage-official-verified-link"
                      className="inline-flex items-center gap-1 font-semibold no-underline hover:underline"
                      style={{ color: "var(--accent-ink)" }}
                    >
                      <MapPin size={12} aria-hidden="true" />
                      {officialPlace?.name ?? (locale === "en" ? "View linked place" : "Xem trang địa điểm")}
                    </Link>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {canPost && isOfficial && (
                <>
                  <Link
                    href={`/places/${encodeURIComponent(page.officialPlaceId!)}?actingFanpageId=${encodeURIComponent(page.id)}`}
                    data-testid="fanpage-goto-branch-reviews"
                    className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold border no-underline transition-colors hover:border-[var(--border-accent)]"
                    style={{
                      borderColor: "var(--border-subtle)",
                      backgroundColor: "var(--surface-subtle)",
                      color: "var(--text-main)",
                    }}
                  >
                    <MessageSquareReply size={14} aria-hidden="true" />
                    <span>{t("fanpage.gotoBranchReviews")}</span>
                  </Link>
                  <Link
                    href={`/messages?fanpage=${encodeURIComponent(page.id)}`}
                    data-testid="fanpage-inbox-link"
                    className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold border no-underline shrink-0 transition-colors hover:border-[var(--border-accent)]"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--border-accent)",
                      color: "var(--accent-ink)",
                    }}
                  >
                    <Mail size={14} aria-hidden="true" />
                    <span>{t("fanpage.openInbox")}</span>
                  </Link>
                </>
              )}

              {isOwner ? (
                <span
                  data-testid="fanpage-owner-pill"
                  className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold border"
                  style={{
                    backgroundColor: "var(--surface-subtle)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-sub)",
                  }}
                >
                  <Crown size={13} style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
                  <span>{locale === "en" ? "Page owner" : "Chủ trang"}</span>
                </span>
              ) : (
                <>
                  <Button
                    type="button"
                    data-testid="fanpage-follow-toggle"
                    className="rounded-full shrink-0"
                    disabled={followPending}
                    variant={following ? "outline" : "default"}
                    onClick={() => void handleToggleFollow()}
                    style={
                      following
                        ? {
                            borderColor: "var(--border-accent)",
                            color: "var(--accent-ink)",
                          }
                        : {
                            backgroundColor: "var(--accent)",
                            color: "var(--accent-fg)",
                          }
                    }
                  >
                    {following ? (
                      <UserCheck size={14} aria-hidden="true" />
                    ) : (
                      <UserPlus size={14} aria-hidden="true" />
                    )}
                    <span>
                      {following ? t("fanpage.following") : t("fanpage.follow")}
                    </span>
                  </Button>
                  {!canPost && Boolean(selfId) && typeof reportFanpage === "function" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid="fanpage-report-toggle"
                      className="rounded-full shrink-0"
                      onClick={() => {
                        setReportOpen((open) => !open);
                        setReportErrorText("");
                      }}
                    >
                      <Flag size={13} aria-hidden="true" />
                      <span>{t("post.report")}</span>
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>

          {followError && (
            <div role="alert" data-testid="fanpage-follow-error" className="fanpage-alert fanpage-wrap">
              {followError}
            </div>
          )}

          {reportStatus === "sent" && (
            <div role="status" className="fanpage-status-banner fanpage-wrap">
              {locale === "en" ? "Report submitted to moderation." : "Đã gửi báo cáo Fanpage tới kiểm duyệt."}
            </div>
          )}

          {reportOpen && !canPost && Boolean(selfId) && (
            <form
              data-testid="fanpage-report-form"
              onSubmit={(event) => void handleReportFanpage(event)}
              className="rounded-2xl border p-3.5 flex flex-col gap-2.5"
              style={{
                backgroundColor: "var(--surface-subtle)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-xs font-semibold" style={{ color: "var(--text-main)" }}>
                  {locale === "en" ? "Report this Fanpage" : "Báo cáo Fanpage này"}
                </strong>
                <select
                  aria-label={locale === "en" ? "Report reason" : "Lý do báo cáo"}
                  value={reportReason}
                  disabled={reportPending}
                  onChange={(event) =>
                    setReportReason(
                      event.target.value as
                        | "SPAM"
                        | "HARASSMENT"
                        | "HATE_SPEECH"
                        | "NUDITY"
                        | "VIOLENCE"
                        | "MISINFORMATION"
                        | "OTHER",
                    )
                  }
                  className="fanpage-select h-8 text-xs"
                >
                  <option value="MISINFORMATION">{locale === "en" ? "Misinformation" : "Thông tin sai lệch"}</option>
                  <option value="SPAM">Spam</option>
                  <option value="HARASSMENT">{locale === "en" ? "Harassment" : "Quấy rối"}</option>
                  <option value="OTHER">{locale === "en" ? "Other" : "Khác"}</option>
                </select>
              </div>
              <Textarea
                rows={2}
                maxLength={500}
                value={reportNote}
                disabled={reportPending}
                onChange={(event) => setReportNote(event.target.value)}
                placeholder={locale === "en" ? "Additional details (optional)" : "Mô tả thêm (tùy chọn)"}
                className="fanpage-textarea"
              />
              {reportErrorText && (
                <p role="alert" className="m-0 text-xs" style={{ color: "var(--danger)" }}>
                  {reportErrorText}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={() => setReportOpen(false)}>
                  {t("fanpage.cancel")}
                </Button>
                <Button type="submit" size="sm" disabled={reportPending} data-testid="fanpage-report-submit">
                  {t("post.reportSubmit")}
                </Button>
              </div>
            </form>
          )}

          {page.description && (
            <p
              className="m-0 text-sm leading-relaxed fanpage-wrap"
              style={{ color: "var(--text-sub)" }}
            >
              {page.description}
            </p>
          )}

          {/* Role-Aware Tab Bar (Public tabs for everyone; Management tabs ONLY for Owner/Manager) */}
          <div
            className="pt-3 border-t flex flex-wrap items-center justify-between gap-2"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <div
              role="tablist"
              aria-label={page.name}
              className="fanpage-tabs"
            >
              {publicTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  data-tab={tab.id}
                  aria-selected={effectiveTab === tab.id}
                  className="fanpage-tab-btn"
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
              {managementTabs.length > 0 && (
                <>
                  <span
                    aria-hidden="true"
                    className="hidden sm:block w-px h-4 mx-1 shrink-0"
                    style={{ backgroundColor: "var(--border-strong)" }}
                  />
                  {managementTabs.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      data-tab={tab.id}
                      aria-selected={effectiveTab === tab.id}
                      className="fanpage-tab-btn"
                      onClick={() => setActiveTab(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </>
              )}
            </div>
          </div>
        </section>
      </AntCard>

      {/* Active Tab Content */}
      {effectiveTab === "posts" && (
        <div className="flex flex-col gap-4 min-w-0">
          {canPost && (
            <AntCard>
              <form
                data-form="fanpage-post"
                onSubmit={handleCreatePost}
                className="flex flex-col gap-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="fanpage-post-content"
                    className="text-sm font-semibold m-0"
                    style={{ color: "var(--text-main)" }}
                  >
                    {t("fanpage.postComposerTitle")}
                  </label>
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium border"
                    style={{
                      backgroundColor: "var(--surface-subtle)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-sub)",
                    }}
                  >
                    <Globe size={12} aria-hidden="true" />
                    <span>
                      {t("composer.privacyPublic")} · {page.name}
                    </span>
                  </span>
                </div>

                {postError && (
                  <div role="alert" className="fanpage-alert fanpage-wrap">
                    {postError}
                  </div>
                )}

                <Textarea
                  id="fanpage-post-content"
                  data-testid="fanpage-post-textarea"
                  value={postContent}
                  onChange={(event) => setPostContent(event.target.value)}
                  placeholder={t("fanpage.postPlaceholder")}
                  rows={3}
                  className="fanpage-textarea"
                  disabled={postPending}
                />

                {postMediaUrls.length > 0 && (
                  <div className="fanpage-evidence-grid">
                    {postMediaUrls.map((url, index) => (
                      <div key={`${url}-${index}`} className="relative">
                        <SecureImage
                          src={url}
                          alt={page.name}
                          className="w-full h-24 object-cover rounded-xl block"
                        />
                        <button
                          type="button"
                          data-testid={`fanpage-post-media-remove-${index}`}
                          aria-label={t("fanpage.verifyEvidenceRemove")}
                          disabled={postPending}
                          onClick={() =>
                            setPostMediaUrls((prev) => prev.filter((_, idx) => idx !== index))
                          }
                          className="absolute top-1.5 right-1.5 inline-flex items-center justify-center size-6 rounded-full border cursor-pointer"
                          style={{
                            backgroundColor: "var(--surface-card)",
                            borderColor: "var(--border-subtle)",
                            color: "var(--danger)",
                          }}
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label
                    htmlFor="fanpage-post-image"
                    data-action="fanpage-post-image"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer px-3.5 py-1.5 rounded-full border transition-colors hover:border-[var(--border-accent)]"
                    style={{
                      backgroundColor: "var(--surface-subtle)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-main)",
                    }}
                  >
                    <ImagePlus size={14} aria-hidden="true" />
                    <span>{t("fanpage.postAddImage")}</span>
                    <input
                      id="fanpage-post-image"
                      type="file"
                      accept={FANPAGE_IMAGE_TYPES.join(",")}
                      onChange={(event) => void handlePostImageSelect(event)}
                      className="sr-only"
                      disabled={postPending}
                    />
                  </label>

                  <AntButton
                    type="primary"
                    htmlType="submit"
                    shape="round"
                    data-testid="fanpage-post-submit"
                    disabled={postPending}
                    icon={<Send size={13} aria-hidden="true" />}
                  >
                    {postPending
                      ? t("fanpage.postPublishing")
                      : t("fanpage.postPublish")}
                  </AntButton>
                </div>
              </form>
            </AntCard>
          )}

          {posts.length === 0 ? (
            <AntCard>
              <div
                className="py-6 text-center text-sm"
                style={{ color: "var(--text-sub)" }}
              >
                {t("fanpage.postEmpty")}
              </div>
            </AntCard>
          ) : (
            <div className="flex flex-col gap-3.5 min-w-0">
              {posts.map((post) => {
                const postId = post.id || post.postId || "";
                const rawPostTime = post.createdAt || post.publishedAt || "";
                const safeMedia = (post.mediaUrls ?? []).filter((url) =>
                  isSafeMediaUrl(url),
                );
                return (
                  <AntCard key={postId}>
                    <article
                      data-testid="fanpage-post-card"
                      className="flex flex-col gap-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            aria-hidden="true"
                            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 text-xs font-bold border"
                            style={{
                              backgroundColor: "var(--accent-soft)",
                              borderColor: "var(--border-accent)",
                              color: "var(--accent-ink)",
                            }}
                          >
                            {initials}
                          </span>
                          <div className="min-w-0">
                            <span className="font-semibold text-sm block truncate" style={{ color: "var(--text-main)" }}>
                              {page.name}
                            </span>
                            {rawPostTime && (
                              <time
                                dateTime={rawPostTime}
                                className="text-[11.5px] tabular-nums block"
                                style={{ color: "var(--text-sub)" }}
                              >
                                {formatFanpageTimestamp(rawPostTime, locale)}
                              </time>
                            )}
                          </div>
                        </div>
                      </div>
                      {post.content && (
                        <p className="m-0 text-sm leading-relaxed whitespace-pre-wrap fanpage-wrap">
                          {post.content}
                        </p>
                      )}
                      {safeMedia.length > 0 && (
                        <div className="fanpage-evidence-grid">
                          {safeMedia.map((url) => (
                            <SecureImage
                              key={url}
                              src={url}
                              alt={page.name}
                              className="w-full max-h-64 object-cover rounded-xl block"
                            />
                          ))}
                        </div>
                      )}
                      {postId && (
                        <div className="pt-2.5 border-t flex justify-end" style={{ borderColor: "var(--border-subtle)" }}>
                          <Link
                            href={`/post/${encodeURIComponent(postId)}`}
                            className="inline-flex items-center gap-1 text-xs font-semibold no-underline hover:underline"
                            style={{ color: "var(--accent-ink)" }}
                          >
                            <span>{t("fanpage.postOpen")}</span>
                            <ArrowRight size={12} aria-hidden="true" />
                          </Link>
                        </div>
                      )}
                    </article>
                  </AntCard>
                );
              })}
            </div>
          )}
        </div>
      )}

      {effectiveTab === "promotions" && (
        <FanpagePromotionsPanel
          page={page}
          officialPlace={officialPlace}
          isOwner={isOwner}
          isManager={isManager}
          followingNonce={followNonce}
          onOpenVerification={() => setActiveTab("verification")}
        />
      )}

      {effectiveTab === "info" && (
        <FanpageInfoPanel
          page={page}
          officialPlace={officialPlace}
          isOwner={isOwner}
          isManager={isManager}
        />
      )}

      {effectiveTab === "verification" && canPost && (
        <FanpageVerificationPanel page={page} isOwner={isOwner} />
      )}

      {effectiveTab === "admins" && (canPost || isSystemAdmin) && (
        <FanpageAdminsPanel
          page={page}
          isOwner={isOwner}
          isManager={isManager}
          onPageUpdated={setPage}
          onSelfLeft={() => setIsManager(false)}
        />
      )}

      {effectiveTab === "followers" && (
        <AntCard>
          <section className="flex flex-col gap-3.5">
            <h3
              className="m-0 text-xs font-semibold uppercase tracking-wider"
              style={{ color: "var(--text-sub)" }}
            >
              {t("fanpage.tabFollowers")} ({followers.length})
            </h3>
            {followers.length === 0 ? (
              <p className="m-0 text-sm" style={{ color: "var(--text-sub)" }}>
                {t("fanpage.followersEmpty")}
              </p>
            ) : (
              <ul className="m-0 p-0 list-none grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {followers.map((follower) => {
                  const info = resolveFollowerName(follower.userId);
                  return (
                    <li
                      key={follower.id}
                      className="rounded-xl border p-3 flex items-center justify-between gap-3 text-sm min-w-0"
                      style={{
                        backgroundColor: "var(--surface-subtle)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          aria-hidden="true"
                          className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 text-xs font-bold border"
                          style={{
                            backgroundColor: "var(--accent-soft)",
                            borderColor: "var(--border-accent)",
                            color: "var(--accent-ink)",
                          }}
                        >
                          {info.initials}
                        </span>
                        <div className="min-w-0">
                          <Link
                            href={`/profile/${encodeURIComponent(follower.userId)}`}
                            className="font-semibold no-underline hover:underline fanpage-wrap block truncate"
                            style={{ color: "var(--text-main)" }}
                          >
                            {info.display}
                          </Link>
                          <span className="text-[11px] tabular-nums block truncate" style={{ color: "var(--text-sub)" }}>
                            {info.handle}
                          </span>
                        </div>
                      </div>
                      {follower.createdAt && (
                        <time
                          dateTime={follower.createdAt}
                          className="text-[11px] tabular-nums shrink-0"
                          style={{ color: "var(--text-sub)" }}
                        >
                          {formatFanpageTimestamp(follower.createdAt, locale)}
                        </time>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {hasMoreFollowers && (
              <div className="flex justify-center pt-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="rounded-full"
                  disabled={loadingMoreFollowers}
                  onClick={() => void handleLoadMoreFollowers()}
                >
                  {loadingMoreFollowers
                    ? t("fanpage.loading")
                    : locale === "en"
                      ? "Load more followers"
                      : "Tải thêm người theo dõi"}
                </Button>
              </div>
            )}
          </section>
        </AntCard>
      )}
    </div>
  );
}
