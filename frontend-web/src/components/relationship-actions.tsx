"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { SessionChangedError } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useSocial } from "@/components/social-provider";
import { DEFAULT_LOCALE, resolveLocaleTools, type Locale } from "@/lib/i18n";
import { userSafeError } from "@/lib/ui-error";
import {
  isRequestAlreadyHandled,
  mapRelationshipError,
  relationshipBadgeText,
  type FriendshipRelationStatus,
  type RelationshipActionContext,
} from "@/lib/social-relationship-contract";
import type { Person } from "@/lib/types";

type Confirmation = "block" | "unfriend";

const USER_REPORT_REASONS = [
  { value: "HARASSMENT", vi: "Quấy rối / công kích", en: "Harassment" },
  { value: "SPAM", vi: "Spam / lừa đảo", en: "Spam / scam" },
  { value: "HATE_SPEECH", vi: "Ngôn từ thù ghét", en: "Hate speech" },
  { value: "NUDITY", vi: "Nội dung nhạy cảm", en: "Nudity" },
  { value: "VIOLENCE", vi: "Bạo lực", en: "Violence" },
  { value: "MISINFORMATION", vi: "Giả mạo / thông tin sai lệch", en: "Impersonation / misinformation" },
  { value: "OTHER", vi: "Nội dung không phù hợp / Lý do khác", en: "Inappropriate content / Other" },
] as const;

function safeLocaleOf(social: unknown): Locale {
  if (typeof resolveLocaleTools === "function") {
    return resolveLocaleTools(social as { locale?: unknown; setLocale?: (next: Locale) => void }).locale;
  }
  return DEFAULT_LOCALE;
}

/** Unfriend confirmation for the friends list; same copy and data-action as the profile dialog. */
export function UnfriendConfirmDialog({ person, open, trigger, onClose }: {
  person: Person;
  open: boolean;
  trigger: HTMLElement | null;
  onClose: () => void;
}) {
  const social = useSocial();
  const locale = safeLocaleOf(social);
  const isEn = locale === "en";
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);

  function close() {
    setError("");
    onClose();
  }

  async function confirm() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      await social.removeFriend(person.id, true);
      onClose();
    } catch (cause) {
      if (cause instanceof SessionChangedError) onClose();
      else setError(mapRelationshipError(cause, "friend", locale));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy.current) close(); }}>
      <DialogContent
        className="platform-dialog"
        data-testid="friends-unfriend-dialog"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = trigger?.isConnected
            ? trigger
            : document.querySelector<HTMLElement>("[data-search]");
          target?.focus();
        }}
      >
        <DialogHeader className="dialog-heading">
          <DialogTitle>
            {isEn ? `Unfriend ${person.name}?` : `Hủy kết bạn với ${person.name}?`}
          </DialogTitle>
        </DialogHeader>
        <DialogDescription>
          {isEn
            ? "Friends-only posts from this person will no longer appear on their profile once confirmed. You can still send a friend request again later."
            : "Bài viết ở chế độ Bạn bè của người này sẽ không còn hiển thị trên trang cá nhân sau khi xác nhận. Bạn vẫn gửi lại lời mời kết bạn được sau đó."}
        </DialogDescription>
        {error && <p className="relationship-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <Button type="button" className="secondary-btn h-auto" disabled={pending} onClick={close}>
            {isEn ? "Cancel" : "Giữ nguyên"}
          </Button>
          <Button
            type="button"
            className="danger-btn h-auto"
            data-action="confirm-unfriend"
            disabled={pending}
            onClick={() => void confirm()}
          >
            {isEn ? "Unfriend" : "Hủy kết bạn"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function RelationshipActions({ person }: { person: Person }) {
  const social = useSocial();
  const locale = safeLocaleOf(social);
  const isEn = locale === "en";
  const {
    friendshipStatuses,
    friends,
    following,
    blocked,
    requestFriend,
    cancelFriendRequest,
    acceptFriend,
    declineFriend,
    removeFriend,
    toggleFollow,
    blockUser,
    unblockUser,
    loadProfile,
    reportTarget,
    setToast,
  } = social;
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmationKind, setConfirmationKind] = useState<Confirmation>("block");
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<string>("HARASSMENT");
  const [reportDetails, setReportDetails] = useState("");
  const [reportError, setReportError] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);

  const isBlocked = blocked.includes(person.id);
  const relation = friendshipStatuses[person.id];
  const status: FriendshipRelationStatus = relation?.status ?? (friends.includes(person.id) ? "FRIENDS" : "NONE");
  const isFollowing = following.includes(person.id);
  const badge = relationshipBadgeText({
    friendship: { status, friendshipId: relation?.friendshipId ?? null },
    following: isFollowing,
    blockedBySelf: isBlocked,
  }, locale);

  async function run(key: string, context: RelationshipActionContext, action: () => Promise<unknown>) {
    if (pending) return;
    setPending(key);
    setError("");
    setStale(false);
    try {
      await action();
      setConfirmOpen(false);
      // The server just changed what this profile may show (AT-08), so re-read it rather than guess.
      void loadProfile(person.id).catch(() => { /* the badge already reflects the confirmed action */ });
    }
    catch (cause) { setError(mapRelationshipError(cause, context, locale)); setStale(isRequestAlreadyHandled(cause)); }
    finally { setPending(""); }
  }

  function ask(kind: Confirmation, event: React.MouseEvent<HTMLButtonElement>) {
    trigger.current = event.currentTarget;
    setError("");
    setConfirmationKind(kind);
    setConfirmOpen(true);
  }

  async function submitUserReport() {
    if (reportSubmitting || typeof reportTarget !== "function") return;
    setReportSubmitting(true);
    setReportError("");
    try {
      await reportTarget("USER", person.id, reportReason, reportDetails.trim());
      setReportOpen(false);
      setReportDetails("");
      setReportReason("HARASSMENT");
      setToast?.(isEn ? "Report submitted. Thank you." : "Đã gửi báo cáo. Cảm ơn bạn.");
    } catch (cause) {
      setReportError(userSafeError(cause, isEn ? "Could not send report. Please try again." : "Không gửi được báo cáo. Vui lòng thử lại.", locale));
    } finally {
      setReportSubmitting(false);
    }
  }

  const confirmUnfriend = confirmationKind === "unfriend";
  return (
    <div className="relationship-actions" data-relationship={badge.tone}>
      <span className="relationship-badge" data-tone={badge.tone}>
        {badge.label}
      </span>
      <p className="relationship-detail">{badge.detail}</p>
      <div className="relationship-buttons">
        {isBlocked ? (
          <Button
            type="button"
            data-action="unblock"
            data-value={person.id}
            className="primary-btn h-auto"
            disabled={!!pending}
            onClick={() => void run("unblock", "block", () => unblockUser(person.id))}
          >
            {isEn ? "Unblock" : "Bỏ chặn"}
          </Button>
        ) : (
          <>
            {status === "NONE" && (
              <Button
                type="button"
                data-action="friend-request"
                data-value={person.id}
                className="primary-btn h-auto rounded-full"
                disabled={!!pending}
                onClick={() => void run("friend", "friend", () => requestFriend(person.id))}
              >
                {isEn ? "Add friend" : "Kết bạn"}
              </Button>
            )}
            {status === "PENDING_SENT" && (
              <Button
                type="button"
                data-action="cancel-request"
                data-value={person.id}
                className="secondary-btn h-auto rounded-full"
                disabled={!!pending}
                onClick={() => void run("cancel", "friend", () => cancelFriendRequest(person.id))}
              >
                {isEn ? "Cancel request" : "Hủy lời mời"}
              </Button>
            )}
            {status === "PENDING_RECEIVED" && (
              <>
                <Button
                  type="button"
                  data-action="accept"
                  data-value={person.id}
                  className="primary-btn h-auto rounded-full"
                  disabled={!!pending}
                  onClick={() => void run("accept", "friend", () => acceptFriend(person.id))}
                >
                  {isEn ? "Accept" : "Chấp nhận"}
                </Button>
                <Button
                  type="button"
                  data-action="decline"
                  data-value={person.id}
                  className="secondary-btn h-auto rounded-full"
                  disabled={!!pending}
                  onClick={() => void run("decline", "friend", () => declineFriend(person.id))}
                >
                  {isEn ? "Decline" : "Từ chối"}
                </Button>
              </>
            )}
            {status === "FRIENDS" && (
              <Button
                type="button"
                data-action="unfriend"
                data-value={person.id}
                className="secondary-btn h-auto rounded-full"
                disabled={!!pending}
                onClick={(event) => ask("unfriend", event)}
              >
                {isEn ? "Unfriend" : "Hủy kết bạn"}
              </Button>
            )}
            <Button
              type="button"
              data-action="follow"
              data-value={person.id}
              className="secondary-btn h-auto rounded-full"
              aria-pressed={isFollowing}
              disabled={!!pending}
              onClick={() => void run("follow", "follow", () => toggleFollow(person.id))}
            >
              {isFollowing ? (isEn ? "Following" : "Đang theo dõi") : (isEn ? "Follow" : "Theo dõi")}
            </Button>
            <Button asChild className="secondary-btn h-auto rounded-full">
              <Link href={`/messages/${encodeURIComponent(person.id)}`}>{isEn ? "Message" : "Nhắn tin"}</Link>
            </Button>
            <Button
              type="button"
              data-action="block"
              data-value={person.id}
              className="danger-btn h-auto rounded-full"
              disabled={!!pending}
              onClick={(event) => ask("block", event)}
            >
              {isEn ? "Block" : "Chặn"}
            </Button>
          </>
        )}
        {typeof reportTarget === "function" && (
          <Button
            type="button"
            data-action="report-user"
            data-testid="relationship-report-user-btn"
            data-value={person.id}
            className="secondary-btn h-auto rounded-full"
            disabled={!!pending}
            onClick={(event) => {
              trigger.current = event.currentTarget;
              setReportError("");
              setReportOpen(true);
            }}
          >
            {isEn ? "Report" : "Báo cáo"}
          </Button>
        )}
      </div>
      {/* A rejection while the dialog is open must land inside it: the page copy sits behind the overlay. */}
      {error && !confirmOpen && (
        <div className="relationship-error" role="alert">
          <p className="m-0">{error}</p>
          {stale && (
            <Button type="button" variant="outline" size="sm" data-action="refresh-relationship" onClick={() => {
              setError(""); setStale(false);
              void loadProfile(person.id).catch(() => { /* the badge keeps its last confirmed state */ });
            }}>
              {isEn ? "Refresh" : "Cập nhật"}
            </Button>
          )}
        </div>
      )}
      {!isBlocked && (
        <Dialog open={confirmOpen} onOpenChange={(open) => { if (!open) setConfirmOpen(false); }}>
          <DialogContent
            className="platform-dialog"
            onCloseAutoFocus={(event) => {
              if (trigger.current?.isConnected) {
                event.preventDefault();
                trigger.current.focus();
              }
            }}
          >
            <DialogHeader className="dialog-heading">
              <DialogTitle>
                {confirmUnfriend
                  ? (isEn ? `Unfriend ${person.name}?` : `Hủy kết bạn với ${person.name}?`)
                  : (isEn ? `Block ${person.name}?` : `Chặn ${person.name}?`)}
              </DialogTitle>
            </DialogHeader>
            <DialogDescription>
              {confirmUnfriend
                ? (isEn
                    ? "Friends-only posts from this person will no longer appear on their profile once confirmed. You can still send a friend request again later."
                    : "Bài viết ở chế độ Bạn bè của người này sẽ không còn hiển thị trên trang cá nhân sau khi xác nhận. Bạn vẫn gửi lại lời mời kết bạn được sau đó.")
                : (isEn
                    ? "Blocking stops new friend requests, follows, comments, reactions, and messages between you two. Earlier history is preserved: previous messages remain readable and existing comments/reactions are not deleted."
                    : "Chặn sẽ dừng lời mời kết bạn, theo dõi, bình luận, cảm xúc và tin nhắn mới giữa hai bạn. Lịch sử trước đó vẫn được giữ lại: tin nhắn cũ vẫn đọc được, bình luận và cảm xúc đã có không bị xoá.")}
            </DialogDescription>
            {error && confirmOpen && <p className="relationship-error" role="alert">{error}</p>}
            <div className="dialog-actions">
              <Button
                type="button"
                className="secondary-btn h-auto"
                disabled={!!pending}
                onClick={() => setConfirmOpen(false)}
              >
                {isEn ? "Cancel" : "Giữ nguyên"}
              </Button>
              <Button
                type="button"
                className="danger-btn h-auto"
                data-action={confirmUnfriend ? "confirm-unfriend" : "confirm-block"}
                disabled={!!pending}
                onClick={() => void run(confirmUnfriend ? "unfriend" : "block", confirmUnfriend ? "friend" : "block",
                  () => confirmUnfriend ? removeFriend(person.id, true) : blockUser(person.id))}
              >
                {confirmUnfriend ? (isEn ? "Unfriend" : "Hủy kết bạn") : (isEn ? "Block user" : "Chặn người dùng")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {typeof reportTarget === "function" && (
        <Dialog open={reportOpen} onOpenChange={(open) => { if (!open && !reportSubmitting) setReportOpen(false); }}>
          <DialogContent
            className="platform-dialog"
            data-testid="relationship-report-user-dialog"
            onCloseAutoFocus={(event) => {
              if (trigger.current?.isConnected) {
                event.preventDefault();
                trigger.current.focus();
              }
            }}
          >
            <DialogHeader className="dialog-heading">
              <DialogTitle>
                {isEn ? `Report ${person.name}` : `Báo cáo ${person.name}`}
              </DialogTitle>
            </DialogHeader>
            <DialogDescription>
              {isEn
                ? "Select a reason so moderators can review this account."
                : "Chọn lý do để quản trị viên xem xét tài khoản này."}
            </DialogDescription>
            <div className="flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-xs font-semibold">
                <span>{isEn ? "Reason" : "Lý do"}</span>
                <select
                  value={reportReason}
                  data-testid="relationship-report-reason"
                  disabled={reportSubmitting}
                  onChange={(event) => setReportReason(event.target.value)}
                  className="rounded-lg border px-2.5 py-2 text-xs bg-[var(--surface-solid)] text-foreground border-[var(--border-strong)]"
                >
                  {USER_REPORT_REASONS.map(item => (
                    <option key={item.value} value={item.value}>
                      {isEn ? item.en : item.vi}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold">
                <span>{isEn ? "Details (optional)" : "Mô tả thêm (tùy chọn)"}</span>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={reportDetails}
                  data-testid="relationship-report-details"
                  disabled={reportSubmitting}
                  placeholder={isEn ? "Add helpful context..." : "Thêm thông tin để hỗ trợ kiểm duyệt..."}
                  onChange={(event) => setReportDetails(event.target.value)}
                  className="rounded-lg border px-2.5 py-2 text-xs bg-[var(--surface-solid)] text-foreground border-[var(--border-strong)]"
                />
              </label>
            </div>
            {reportError && <p className="relationship-error" role="alert">{reportError}</p>}
            <div className="dialog-actions">
              <Button
                type="button"
                className="secondary-btn h-auto"
                disabled={reportSubmitting}
                onClick={() => setReportOpen(false)}
              >
                {isEn ? "Cancel" : "Hủy"}
              </Button>
              <Button
                type="button"
                className="danger-btn h-auto"
                data-testid="relationship-report-submit"
                disabled={reportSubmitting}
                onClick={() => void submitUserReport()}
              >
                {reportSubmitting ? (isEn ? "Sending…" : "Đang gửi…") : (isEn ? "Submit report" : "Gửi báo cáo")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
