"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowRightLeft,
  Crown,
  LogOut,
  Search,
  Shield,
  Trash2,
  UserPlus,
} from "lucide-react";
import "@/app/pages/fanpage.css";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ProfileDto } from "@/lib/backend";
import {
  addOrUpdateFanpageAdmin,
  listFanpageAdmins,
  removeFanpageAdmin,
  searchUsers,
  transferFanpageOwner,
} from "@/lib/fanpage-api";
import {
  ASSIGNABLE_ADMIN_ROLES,
  FANPAGE_TRANSFER_REASON_MAX_CHARS,
  mapFanpageError,
  validateAddAdminInput,
  validateOwnerTransferInput,
  type AssignableAdminRole,
  type FanpageDto,
  type PageAdminDto,
} from "@/lib/fanpage-contract";
import {
  DEFAULT_LOCALE,
  resolveLocaleTools,
  translate,
  type CopyKey,
  type Locale,
} from "@/lib/i18n";
import { useSocial } from "./social-provider";
import { useSystemAdminAccess } from "./system-admin-access";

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

export function FanpageAdminsPanel({
  page,
  isOwner,
  isManager = false,
  onPageUpdated,
  onSelfLeft,
}: {
  page: FanpageDto;
  isOwner: boolean;
  isManager?: boolean;
  onPageUpdated?: (next: FanpageDto) => void;
  onSelfLeft?: () => void;
}) {
  const social = useSocial();
  const { locale, t } = safeLocale(social);
  const selfId = social?.self?.id ?? "";
  const ensureProfiles = social?.ensureProfiles;
  const systemAdmin = useSystemAdminAccess();
  const canReadRoster = isOwner || isManager || systemAdmin.authorized;

  const isUuidLike = (value: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.trim());

  const [userQuery, setUserQuery] = useState("");
  const [searchResults, setSearchResults] = useState<ProfileDto[]>([]);
  const [userId, setUserId] = useState("");
  const [role, setRole] = useState<AssignableAdminRole>("EDITOR");
  const [rosterReload, setRosterReload] = useState(0);
  const rosterKey = canReadRoster ? `${page.id}:${rosterReload}` : "";
  const [rosterData, setRosterData] = useState<{
    key: string;
    admins: PageAdminDto[];
    errorCause: unknown;
  } | null>(null);
  const [confirmingLeave, setConfirmingLeave] = useState(false);

  const [transferQuery, setTransferQuery] = useState("");
  const [transferSearchResults, setTransferSearchResults] = useState<ProfileDto[]>([]);
  const [transferNewOwnerId, setTransferNewOwnerId] = useState("");
  const [transferDemoteRole, setTransferDemoteRole] = useState<AssignableAdminRole>("ADMIN");
  const [transferReason, setTransferReason] = useState("");
  const [confirmingTransfer, setConfirmingTransfer] = useState(false);

  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!isOwner && !isManager && !systemAdmin.authorized) {
      return;
    }
    const targetKey = `${page.id}:${rosterReload}`;
    let alive = true;
    void listFanpageAdmins(page.id)
      .then((list) => {
        if (!alive) return;
        setRosterData({ key: targetKey, admins: list, errorCause: null });
        if (list.length > 0 && typeof ensureProfiles === "function") {
          void ensureProfiles(list.map((item) => item.userId)).catch(() => {});
        }
      })
      .catch((cause) => {
        if (!alive) return;
        setRosterData({ key: targetKey, admins: [], errorCause: cause });
      });
    return () => {
      alive = false;
    };
  }, [page.id, isOwner, isManager, systemAdmin.authorized, rosterReload, ensureProfiles]);

  const admins = canReadRoster && rosterData ? rosterData.admins : [];
  const rosterLoading = Boolean(canReadRoster && rosterData?.key !== rosterKey);
  const rosterErrorCause =
    canReadRoster && rosterData?.key === rosterKey ? rosterData.errorCause : null;

  async function handleSearchUsers() {
    setError("");
    if (!userQuery.trim()) {
      setSearchResults([]);
      return;
    }
    try {
      const res = await searchUsers(userQuery.trim(), 0, 10);
      setSearchResults(
        (res.content ?? []).filter((user) => user.id !== page.ownerId),
      );
    } catch (cause) {
      setError(mapFanpageError(cause, "general", locale));
    }
  }

  async function handleSearchTransferUsers() {
    setError("");
    if (!transferQuery.trim()) {
      setTransferSearchResults([]);
      return;
    }
    try {
      const res = await searchUsers(transferQuery.trim(), 0, 10);
      setTransferSearchResults(
        (res.content ?? []).filter((user) => user.id !== page.ownerId),
      );
    } catch (cause) {
      setError(mapFanpageError(cause, "general", locale));
    }
  }

  async function handleAssign(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    const trimmedUserId = userId.trim();
    const validation = validateAddAdminInput(trimmedUserId, role, locale);
    if (validation) {
      setError(validation);
      return;
    }
    if (trimmedUserId === page.ownerId) {
      setError(t("fanpage.adminsAntiEscalation"));
      return;
    }
    setPending(true);
    try {
      const saved = await addOrUpdateFanpageAdmin(page.id, {
        userId: trimmedUserId,
        role,
      });
      setRosterData((prev) => ({
        key: prev?.key ?? rosterKey,
        admins: [
          ...(prev?.admins ?? []).filter((item) => item.userId !== saved.userId),
          saved,
        ],
        errorCause: null,
      }));
      setNotice(
        t("fanpage.adminsAddedOk", {
          role: saved.role,
          userId: saved.userId,
        }),
      );
    } catch (cause) {
      setError(mapFanpageError(cause, "manage_admins", locale));
    } finally {
      setPending(false);
    }
  }

  async function handleRemove(targetUserId: string) {
    setError("");
    setNotice("");
    const trimmed = targetUserId.trim();
    if (!trimmed) {
      setError(
        locale === "en"
          ? "Please enter a user ID to remove."
          : "Vui lòng nhập mã người dùng cần gỡ quyền.",
      );
      return;
    }
    if (trimmed === page.ownerId) {
      setError(t("fanpage.adminsAntiEscalation"));
      return;
    }
    setPending(true);
    try {
      await removeFanpageAdmin(page.id, trimmed);
      setRosterData((prev) => ({
        key: prev?.key ?? rosterKey,
        admins: (prev?.admins ?? []).filter((item) => item.userId !== trimmed),
        errorCause: null,
      }));
      setNotice(t("fanpage.adminsRemovedOk", { userId: trimmed }));
    } catch (cause) {
      setError(mapFanpageError(cause, "manage_admins", locale));
    } finally {
      setPending(false);
    }
  }

  async function handleSelfLeaveConfirm() {
    if (!selfId || isOwner) return;
    setError("");
    setNotice("");
    setPending(true);
    try {
      await removeFanpageAdmin(page.id, selfId);
      setConfirmingLeave(false);
      setRosterData(null);
      setNotice(t("fanpage.adminsSelfLeaveSuccess"));
      onSelfLeft?.();
    } catch (cause) {
      setError(mapFanpageError(cause, "manage_admins", locale));
    } finally {
      setPending(false);
    }
  }

  function handlePrepareOwnerTransfer() {
    setError("");
    setNotice("");
    const validation = validateOwnerTransferInput(
      {
        newOwnerUserId: transferNewOwnerId,
        demotePreviousOwnerTo: transferDemoteRole,
        reason: transferReason,
      },
      page.ownerId,
      locale,
    );
    if (validation) {
      setError(validation);
      return;
    }
    setConfirmingTransfer(true);
  }

  async function handleConfirmOwnerTransfer() {
    setError("");
    setNotice("");
    const validation = validateOwnerTransferInput(
      {
        newOwnerUserId: transferNewOwnerId,
        demotePreviousOwnerTo: transferDemoteRole,
        reason: transferReason,
      },
      page.ownerId,
      locale,
    );
    if (validation) {
      setError(validation);
      setConfirmingTransfer(false);
      return;
    }
    setPending(true);
    try {
      const res = await transferFanpageOwner(page.id, {
        newOwnerUserId: transferNewOwnerId.trim(),
        demotePreviousOwnerTo: transferDemoteRole,
        reason: transferReason.trim() || undefined,
      });
      setConfirmingTransfer(false);
      setTransferNewOwnerId("");
      setTransferReason("");
      setTransferSearchResults([]);
      onPageUpdated?.({ ...page, ownerId: res.newOwnerId });
      setNotice(
        t("fanpage.ownerTransferSuccess", {
          previousOwnerId: res.previousOwnerId,
          newOwnerId: res.newOwnerId,
          role: res.previousOwnerNewRole,
        }),
      );
      setRosterReload((c) => c + 1);
    } catch (cause) {
      setError(mapFanpageError(cause, "owner_transfer", locale));
    } finally {
      setPending(false);
    }
  }

  const sortedAdmins = [...admins].sort((a, b) => {
    if (a.role === "OWNER" && b.role !== "OWNER") return -1;
    if (a.role !== "OWNER" && b.role === "OWNER") return 1;
    return (a.addedAt ?? "").localeCompare(b.addedAt ?? "");
  });
  const hasOwnerInRoster = sortedAdmins.some((item) => item.role === "OWNER");
  const myAdminEntry = selfId ? admins.find((item) => item.userId === selfId) : undefined;
  const canSelfLeave =
    !isOwner &&
    Boolean(myAdminEntry && (myAdminEntry.role === "ADMIN" || myAdminEntry.role === "EDITOR"));
  const rosterError = rosterErrorCause
    ? mapFanpageError(rosterErrorCause, "general", locale)
    : "";

  const knownNames = new Map<string, string>();
  if (social?.self?.id && social?.self?.name) knownNames.set(social.self.id, social.self.name);
  if (Array.isArray(social?.people)) {
    for (const p of social.people) {
      if (p?.id && p?.name) knownNames.set(p.id, p.name);
    }
  }
  for (const u of [...searchResults, ...transferSearchResults]) {
    if (u?.id && u?.fullName) knownNames.set(u.id, u.fullName);
  }
  function resolveMemberLabel(targetId: string, ownerFallback = false): string {
    const resolved = knownNames.get(targetId);
    if (resolved) return resolved;
    if (isUuidLike(targetId)) {
      if (ownerFallback) return locale === "en" ? "Page owner" : "Chủ trang";
      return locale === "en" ? `Member #${targetId.slice(0, 8)}` : `Thành viên #${targetId.slice(0, 8)}`;
    }
    return targetId;
  }

  return (
    <div className="bento-shell">
      <section className="bento-core p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            className="m-0 text-base font-bold flex items-center gap-2"
            style={{ color: "var(--text-main)" }}
          >
            <Shield size={16} aria-hidden="true" />
            <span>{t("fanpage.adminsHeading")}</span>
          </h2>
        </div>

        {/* Shared Feedback Banners (always rendered outside isOwner branch) */}
        {error && (
          <div role="alert" className="fanpage-alert fanpage-wrap">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="fanpage-status-banner fanpage-wrap">
            {notice}
          </div>
        )}

        {/* Immutable OWNER fallback row when viewer lacks live roster access or before load */}
        {(!canReadRoster || !hasOwnerInRoster) && (
          <div
            data-testid="fanpage-owner-row"
            data-owner-id={page.ownerId}
            className="rounded-2xl border p-3.5 flex flex-wrap items-center justify-between gap-2 min-w-0"
            style={{
              backgroundColor: "var(--surface-subtle)",
              borderColor: "var(--border-accent)",
            }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Crown size={15} className="shrink-0" style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
              <span className="text-sm font-bold fanpage-wrap tabular-nums">
                {resolveMemberLabel(page.ownerId, true)}
              </span>
            </div>
            <span className="fanpage-status-pill" data-status="APPROVED">
              {t("fanpage.adminsOwnerBadge")}
            </span>
          </div>
        )}

        <p
          className="m-0 text-xs fanpage-wrap"
          style={{ color: "var(--text-sub)" }}
        >
          {t("fanpage.adminsAntiEscalation")}
        </p>

        {/* Live Admin Roster (for page managers & System Admin) */}
        {canReadRoster && (
          <div
            data-testid="fanpage-admins-roster"
            className="flex flex-col gap-2 pt-2 border-t"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <h3
              className="m-0 text-xs font-bold uppercase tracking-wide"
              style={{ color: "var(--text-sub)" }}
            >
              {t("fanpage.adminsRosterHeading")}
            </h3>
            {rosterLoading && (
              <p role="status" className="m-0 text-xs" style={{ color: "var(--text-sub)" }}>
                {t("fanpage.adminsRosterLoading")}
              </p>
            )}
            {rosterError && (
              <div role="alert" className="fanpage-alert flex flex-wrap items-center justify-between gap-2 fanpage-wrap">
                <span>{rosterError || t("fanpage.adminsRosterError")}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  onClick={() => setRosterReload((c) => c + 1)}
                >
                  {t("fanpage.adminsRosterRetry")}
                </Button>
              </div>
            )}
            {sortedAdmins.map((admin) =>
              admin.role === "OWNER" ? (
                <div
                  key={admin.userId}
                  data-testid="fanpage-owner-row"
                  data-owner-id={admin.userId}
                  className="rounded-2xl border p-3.5 flex flex-wrap items-center justify-between gap-2 min-w-0"
                  style={{
                    backgroundColor: "var(--surface-subtle)",
                    borderColor: "var(--border-accent)",
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Crown size={15} className="shrink-0" style={{ color: "var(--accent-ink)" }} aria-hidden="true" />
                    <span className="text-sm font-bold fanpage-wrap tabular-nums">
                      {resolveMemberLabel(admin.userId, true)}
                    </span>
                  </div>
                  <span className="fanpage-status-pill" data-status="APPROVED">
                    {t("fanpage.adminsOwnerBadge")}
                  </span>
                </div>
              ) : (
                <div
                  key={admin.userId}
                  data-testid={`fanpage-admin-row-${admin.userId}`}
                  data-role={admin.role}
                  className="rounded-2xl border p-3 flex flex-wrap items-center justify-between gap-2 min-w-0"
                  style={{
                    backgroundColor: "var(--surface-subtle)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-semibold tabular-nums fanpage-wrap">
                      {resolveMemberLabel(admin.userId)}
                    </span>
                    <span className="fanpage-status-pill" data-status="PENDING">
                      {admin.role === "ADMIN"
                        ? t("fanpage.roleAdmin")
                        : admin.role === "EDITOR"
                          ? t("fanpage.roleEditor")
                          : admin.role}
                    </span>
                  </div>
                  {isOwner && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-testid={`fanpage-admin-remove-${admin.userId}`}
                      disabled={pending}
                      onClick={() => void handleRemove(admin.userId)}
                      style={{ color: "var(--danger)" }}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span>{t("fanpage.adminsRemove")}</span>
                    </Button>
                  )}
                </div>
              ),
            )}
          </div>
        )}

        {/* Non-OWNER Self-Leave Action (ADMIN / EDITOR only) */}
        {canSelfLeave && (
          <div
            className="rounded-2xl border p-3.5 flex flex-col gap-2.5"
            style={{
              backgroundColor: "var(--surface-subtle)",
              borderColor: "var(--border-subtle)",
            }}
          >
            {!confirmingLeave ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold fanpage-wrap" style={{ color: "var(--text-sub)" }}>
                  {myAdminEntry?.role === "ADMIN"
                    ? t("fanpage.roleAdmin")
                    : myAdminEntry?.role === "EDITOR"
                      ? t("fanpage.roleEditor")
                      : myAdminEntry?.role}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="fanpage-admin-self-leave"
                  className="rounded-full"
                  disabled={pending}
                  onClick={() => setConfirmingLeave(true)}
                  style={{ color: "var(--danger)", borderColor: "var(--danger)" }}
                >
                  <LogOut size={14} aria-hidden="true" />
                  <span>{t("fanpage.adminsSelfLeaveButton")}</span>
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <p className="m-0 text-xs font-semibold fanpage-wrap" style={{ color: "var(--text-main)" }}>
                  {t("fanpage.adminsSelfLeaveConfirmPrompt")}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    data-testid="fanpage-admin-self-leave-confirm"
                    className="rounded-full"
                    disabled={pending}
                    onClick={() => void handleSelfLeaveConfirm()}
                    style={{ backgroundColor: "var(--danger)", color: "var(--danger-hover-text)" }}
                  >
                    {t("fanpage.adminsSelfLeaveConfirm")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="rounded-full"
                    disabled={pending}
                    onClick={() => setConfirmingLeave(false)}
                  >
                    {t("fanpage.cancel")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {!isOwner ? (
          <div role="status" className="fanpage-status-banner fanpage-wrap">
            {t("fanpage.adminsOwnerOnlyNotice")}
          </div>
        ) : (
          <>
            {/* User Search Picker */}
            <div className="flex flex-col gap-2">
              <label
                htmlFor="fanpage-admin-user-search"
                className="text-xs font-semibold uppercase tracking-wide"
                style={{ color: "var(--text-sub)" }}
              >
                {t("fanpage.adminsSearchLabel")}
              </label>
              <div className="flex flex-wrap sm:flex-nowrap gap-2">
                <Input
                  id="fanpage-admin-user-search"
                  value={userQuery}
                  onChange={(event) => setUserQuery(event.target.value)}
                  placeholder={t("fanpage.adminsSearchPlaceholder")}
                  className="fanpage-input flex-1"
                  disabled={pending}
                />
                <Button
                  type="button"
                  variant="secondary"
                  className="rounded-full shrink-0"
                  disabled={pending}
                  onClick={() => void handleSearchUsers()}
                >
                  <Search size={14} aria-hidden="true" />
                  <span>{t("fanpage.searchSubmit")}</span>
                </Button>
              </div>
              {searchResults.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {searchResults.map((user) => (
                    <button
                      key={user.id}
                      type="button"
                      onClick={() => setUserId(user.id)}
                      className="rounded-full px-3 py-1 text-xs font-semibold border cursor-pointer"
                      style={{
                        backgroundColor: "var(--surface-subtle)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--text-main)",
                      }}
                    >
                      {user.fullName || resolveMemberLabel(user.id)}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Assign / Remove Form */}
            <form
              data-form="fanpage-admins"
              onSubmit={handleAssign}
              className="flex flex-col gap-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="fanpage-admin-userid"
                    className="text-xs font-semibold uppercase tracking-wide"
                    style={{ color: "var(--text-sub)" }}
                  >
                    {t("fanpage.adminsUserIdLabel")}
                  </label>
                  <Input
                    id="fanpage-admin-userid"
                    data-testid="fanpage-admin-userid-input"
                    value={userId}
                    onChange={(event) => setUserId(event.target.value)}
                    placeholder={t("fanpage.adminsUserIdPlaceholder")}
                    className="fanpage-input"
                    disabled={pending}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="fanpage-admin-role"
                    className="text-xs font-semibold uppercase tracking-wide"
                    style={{ color: "var(--text-sub)" }}
                  >
                    {t("fanpage.adminsRoleLabel")}
                  </label>
                  <select
                    id="fanpage-admin-role"
                    data-testid="fanpage-admin-role-select"
                    value={role}
                    onChange={(event) =>
                      setRole(event.target.value as AssignableAdminRole)
                    }
                    className="fanpage-select"
                    disabled={pending}
                  >
                    {ASSIGNABLE_ADMIN_ROLES.map((assignableRole) => (
                      <option key={assignableRole} value={assignableRole}>
                        {assignableRole === "ADMIN"
                          ? t("fanpage.roleAdmin")
                          : assignableRole === "EDITOR"
                            ? t("fanpage.roleEditor")
                            : assignableRole}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  data-testid="fanpage-admin-assign-submit"
                  className="rounded-full"
                  disabled={pending}
                  style={{
                    backgroundColor: "var(--accent)",
                    color: "var(--accent-fg)",
                  }}
                >
                  <UserPlus size={14} aria-hidden="true" />
                  <span>{t("fanpage.adminsAddSubmit")}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  data-testid="fanpage-admin-remove-by-id"
                  className="rounded-full"
                  disabled={pending}
                  onClick={() => void handleRemove(userId)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  <span>{t("fanpage.adminsRemoveById")}</span>
                </Button>
              </div>
            </form>
          </>
        )}

        {/* Platform Admin Owner Transfer Card (System ADMIN ONLY) */}
        {systemAdmin.authorized && (
          <div
            data-testid="fanpage-owner-transfer-card"
            className="rounded-2xl border p-4 flex flex-col gap-3 mt-1"
            style={{
              backgroundColor: "var(--surface-subtle)",
              borderColor: "var(--border-accent)",
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3
                className="m-0 text-sm font-bold flex items-center gap-2"
                style={{ color: "var(--text-main)" }}
              >
                <ArrowRightLeft size={15} aria-hidden="true" />
                <span>{t("fanpage.ownerTransferHeading")}</span>
              </h3>
              <span className="fanpage-status-pill" data-status="PENDING">
                {t("fanpage.ownerTransferPlatformBadge")}
              </span>
            </div>

            <div className="flex flex-col gap-2">
              <label
                htmlFor="fanpage-owner-transfer-search"
                className="text-xs font-semibold uppercase tracking-wide"
                style={{ color: "var(--text-sub)" }}
              >
                {t("fanpage.adminsSearchLabel")}
              </label>
              <div className="flex flex-wrap sm:flex-nowrap gap-2">
                <Input
                  id="fanpage-owner-transfer-search"
                  data-testid="fanpage-owner-transfer-search-input"
                  value={transferQuery}
                  onChange={(event) => setTransferQuery(event.target.value)}
                  placeholder={t("fanpage.adminsSearchPlaceholder")}
                  className="fanpage-input flex-1"
                  disabled={pending}
                />
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="fanpage-owner-transfer-search-btn"
                  className="rounded-full shrink-0"
                  disabled={pending}
                  onClick={() => void handleSearchTransferUsers()}
                >
                  <Search size={14} aria-hidden="true" />
                  <span>{t("fanpage.searchSubmit")}</span>
                </Button>
              </div>
              {transferSearchResults.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {transferSearchResults.map((user) => (
                    <button
                      key={user.id}
                      type="button"
                      data-testid={`fanpage-owner-transfer-suggestion-${user.id}`}
                      onClick={() => setTransferNewOwnerId(user.id)}
                      className="rounded-full px-3 py-1 text-xs font-semibold border cursor-pointer"
                      style={{
                        backgroundColor: "var(--surface-card)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--text-main)",
                      }}
                    >
                      {user.fullName || resolveMemberLabel(user.id)}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="fanpage-owner-transfer-userid"
                  className="text-xs font-semibold uppercase tracking-wide"
                  style={{ color: "var(--text-sub)" }}
                >
                  {t("fanpage.ownerTransferNewOwnerLabel")}
                </label>
                <Input
                  id="fanpage-owner-transfer-userid"
                  data-testid="fanpage-owner-transfer-userid"
                  value={transferNewOwnerId}
                  onChange={(event) => setTransferNewOwnerId(event.target.value)}
                  placeholder={t("fanpage.adminsUserIdPlaceholder")}
                  className="fanpage-input"
                  disabled={pending}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="fanpage-owner-transfer-demote"
                  className="text-xs font-semibold uppercase tracking-wide"
                  style={{ color: "var(--text-sub)" }}
                >
                  {t("fanpage.ownerTransferDemoteLabel")}
                </label>
                <select
                  id="fanpage-owner-transfer-demote"
                  data-testid="fanpage-owner-transfer-demote"
                  value={transferDemoteRole}
                  onChange={(event) =>
                    setTransferDemoteRole(event.target.value as AssignableAdminRole)
                  }
                  className="fanpage-select"
                  disabled={pending}
                >
                  {ASSIGNABLE_ADMIN_ROLES.map((demoteOption) => (
                    <option key={demoteOption} value={demoteOption}>
                      {demoteOption}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="fanpage-owner-transfer-reason"
                className="text-xs font-semibold uppercase tracking-wide"
                style={{ color: "var(--text-sub)" }}
              >
                {t("fanpage.ownerTransferReasonLabel")}
              </label>
              <Textarea
                id="fanpage-owner-transfer-reason"
                data-testid="fanpage-owner-transfer-reason"
                value={transferReason}
                onChange={(event) => setTransferReason(event.target.value)}
                placeholder={t("fanpage.ownerTransferReasonPlaceholder")}
                maxLength={FANPAGE_TRANSFER_REASON_MAX_CHARS}
                rows={2}
                className="fanpage-textarea"
                disabled={pending}
              />
            </div>

            {!confirmingTransfer ? (
              <div>
                <Button
                  type="button"
                  data-testid="fanpage-owner-transfer-submit"
                  className="rounded-full"
                  disabled={pending}
                  onClick={handlePrepareOwnerTransfer}
                  style={{
                    backgroundColor: "var(--accent)",
                    color: "var(--accent-fg)",
                  }}
                >
                  <ArrowRightLeft size={14} aria-hidden="true" />
                  <span>{t("fanpage.ownerTransferSubmit")}</span>
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <p className="m-0 text-xs font-semibold fanpage-wrap" style={{ color: "var(--text-main)" }}>
                  {t("fanpage.ownerTransferConfirmPrompt", { userId: transferNewOwnerId.trim() })}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    data-testid="fanpage-owner-transfer-confirm"
                    className="rounded-full"
                    disabled={pending}
                    onClick={() => void handleConfirmOwnerTransfer()}
                    style={{ backgroundColor: "var(--accent)", color: "var(--accent-fg)" }}
                  >
                    {t("fanpage.ownerTransferConfirm")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="rounded-full"
                    disabled={pending}
                    onClick={() => setConfirmingTransfer(false)}
                  >
                    {t("fanpage.cancel")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
