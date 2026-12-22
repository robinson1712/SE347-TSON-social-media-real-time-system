import type { CopyKey, Locale } from "./i18n.ts";
import { sanitizeUiError } from "./ui-error.ts";

export const REPORT_STATUSES = ["PENDING", "DISMISSED", "ACTION_TAKEN"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const REPORT_TARGET_TYPES = [
  "POST",
  "COMMENT",
  "REEL",
  "STORY",
  "USER",
  "GROUP",
  "FANPAGE",
  "FANPAGE_PROMOTION",
] as const;
export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

export const REPORT_REASONS = [
  "SPAM",
  "HARASSMENT",
  "HATE_SPEECH",
  "NUDITY",
  "VIOLENCE",
  "MISINFORMATION",
  "OTHER",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_REASON_COPY_KEYS: Record<ReportReason, CopyKey> = {
  SPAM: "report.reasonSpam",
  HARASSMENT: "report.reasonHarassment",
  HATE_SPEECH: "report.reasonHateSpeech",
  NUDITY: "report.reasonNudity",
  VIOLENCE: "report.reasonViolence",
  MISINFORMATION: "report.reasonMisinformation",
  OTHER: "report.reasonOther",
};

export const MODERATION_ACTIONS = ["DISMISS", "REMOVE_CONTENT"] as const;
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

export const AUDIT_OUTCOMES = ["SUCCESS", "DENIED", "FAILED"] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

export const ACCOUNT_STATUSES = ["ACTIVE", "BANNED"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const ACCOUNT_REASON_MAX_LENGTH = 500;
export const ADMIN_AUDIT_MAX_PAGE_SIZE = 100;

const RETIRED_TARGET_SET = new Set<string>(["REEL", "STORY", "GROUP"]);
const REPORT_STATUS_SET = new Set<string>(REPORT_STATUSES);
const REPORT_TARGET_SET = new Set<string>(REPORT_TARGET_TYPES);
const REPORT_REASON_SET = new Set<string>(REPORT_REASONS);
const ACCOUNT_STATUS_SET = new Set<string>(ACCOUNT_STATUSES);

export type ModerationReportDto = {
  id: string;
  reporterId: string;
  targetType: ReportTargetType;
  targetId: string;
  reason: ReportReason;
  description: string | null;
  status: ReportStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  resolutionNote: string | null;
  createdAt: string | null;
};

export type AdminPageResult<T> = {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  last: boolean;
};

export type ModerationReportPage = AdminPageResult<ModerationReportDto>;

export type AdminAuditLogDto = {
  id: string;
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  outcome: string;
  reason: string | null;
  detail: string | null;
  sourceService: string;
  occurredAt: string;
};

export type AdminAuditLogPage = AdminPageResult<AdminAuditLogDto>;

export type AccountStatusResponseDto = {
  accountId: string;
  status: AccountStatus;
};

export type AdminMetricSourceDefinition = {
  id: "pendingReports" | "totalReports" | "auditLogs" | "pendingQueues";
  endpoint: string;
  formula: string;
};

export const ADMIN_METRIC_SOURCES: readonly AdminMetricSourceDefinition[] = [
  {
    id: "pendingReports",
    endpoint: "GET /api/moderation/reports?status=PENDING&size=1",
    formula: "data.totalElements",
  },
  {
    id: "totalReports",
    endpoint: "GET /api/moderation/reports?page=0&size=100",
    formula: "data.totalElements (breakdown on loaded page <= 100)",
  },
  {
    id: "auditLogs",
    endpoint: "GET /api/moderation/audit-logs?page=0&size=100",
    formula: "data.totalElements (outcomes on loaded page <= 100)",
  },
  {
    id: "pendingQueues",
    endpoint:
      "GET /api/place-proposals?status=PENDING&size=100 + GET /api/fanpage-verifications?status=PENDING&size=1",
    formula: "proposals.length + verifications.totalElements (allSettled)",
  },
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function optionalNullableString(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "string" ? value : undefined;
}

function parsePageEnvelope<T>(
  value: unknown,
  itemParser: (item: unknown) => T | null,
): AdminPageResult<T> | null {
  if (!isPlainObject(value)) return null;
  const { content, page, size, totalElements, totalPages, last } = value;
  if (
    !Array.isArray(content) ||
    !isNonNegativeInt(page) ||
    !isNonNegativeInt(size) ||
    !isNonNegativeInt(totalElements) ||
    !isNonNegativeInt(totalPages) ||
    typeof last !== "boolean"
  ) {
    return null;
  }
  const items: T[] = [];
  for (const raw of content) {
    const parsed = itemParser(raw);
    if (!parsed) return null;
    items.push(parsed);
  }
  return { content: items, page, size, totalElements, totalPages, last };
}

export function isRetiredReportTargetType(targetType: ReportTargetType | string): boolean {
  return RETIRED_TARGET_SET.has(targetType);
}

export function parseModerationReport(value: unknown): ModerationReportDto | null {
  if (!isPlainObject(value)) return null;
  const { id, reporterId, targetType, targetId, reason, status } = value;
  if (
    !isNonBlankString(id) ||
    !isNonBlankString(reporterId) ||
    !isNonBlankString(targetId) ||
    typeof targetType !== "string" ||
    !REPORT_TARGET_SET.has(targetType) ||
    typeof reason !== "string" ||
    !REPORT_REASON_SET.has(reason) ||
    typeof status !== "string" ||
    !REPORT_STATUS_SET.has(status)
  ) {
    return null;
  }
  const description = optionalNullableString(value.description);
  const reviewedBy = optionalNullableString(value.reviewedBy);
  const reviewedAt = optionalNullableString(value.reviewedAt);
  const resolutionNote = optionalNullableString(value.resolutionNote);
  const createdAt = optionalNullableString(value.createdAt);
  if (
    description === undefined ||
    reviewedBy === undefined ||
    reviewedAt === undefined ||
    resolutionNote === undefined ||
    createdAt === undefined
  ) {
    return null;
  }
  return {
    id: id.trim(),
    reporterId: reporterId.trim(),
    targetType: targetType as ReportTargetType,
    targetId: targetId.trim(),
    reason: reason as ReportReason,
    description,
    status: status as ReportStatus,
    reviewedBy,
    reviewedAt,
    resolutionNote,
    createdAt,
  };
}

export function parseModerationReportPage(value: unknown): ModerationReportPage | null {
  return parsePageEnvelope(value, parseModerationReport);
}

export function parseAdminAuditLog(value: unknown): AdminAuditLogDto | null {
  if (!isPlainObject(value)) return null;
  const { id, actorId, action, targetType, targetId, outcome, sourceService, occurredAt } = value;
  if (
    !isNonBlankString(id) ||
    !isNonBlankString(actorId) ||
    !isNonBlankString(action) ||
    !isNonBlankString(targetType) ||
    !isNonBlankString(targetId) ||
    !isNonBlankString(outcome) ||
    !isNonBlankString(sourceService) ||
    !isNonBlankString(occurredAt)
  ) {
    return null;
  }
  const reason = optionalNullableString(value.reason);
  const detail = optionalNullableString(value.detail);
  if (reason === undefined || detail === undefined) return null;
  return {
    id: id.trim(),
    actorId: actorId.trim(),
    action: action.trim(),
    targetType: targetType.trim(),
    targetId: targetId.trim(),
    outcome: outcome.trim(),
    reason,
    detail,
    sourceService: sourceService.trim(),
    occurredAt: occurredAt.trim(),
  };
}

export function parseAdminAuditLogPage(value: unknown): AdminAuditLogPage | null {
  return parsePageEnvelope(value, parseAdminAuditLog);
}

export function parseAccountStatusResponse(value: unknown): AccountStatusResponseDto | null {
  if (!isPlainObject(value)) return null;
  const { accountId, status } = value;
  if (!isNonBlankString(accountId) || typeof status !== "string" || !ACCOUNT_STATUS_SET.has(status)) {
    return null;
  }
  return {
    accountId: accountId.trim(),
    status: status as AccountStatus,
  };
}

export function validateAccountReason(reason: string, locale: Locale = "vi"): string | null {
  const trimmed = reason.trim();
  if (trimmed.length === 0) {
    return locale === "en"
      ? "Please enter an administrative reason."
      : "Vui lòng nhập lý do thao tác quản trị.";
  }
  if (trimmed.length > ACCOUNT_REASON_MAX_LENGTH) {
    return locale === "en"
      ? `Reason must not exceed ${ACCOUNT_REASON_MAX_LENGTH} characters.`
      : `Lý do không được vượt quá ${ACCOUNT_REASON_MAX_LENGTH} ký tự.`;
  }
  return null;
}

export type ReportSummaryBreakdown = {
  total: number;
  byStatus: Record<ReportStatus, number>;
  byTargetType: Record<ReportTargetType, number>;
  byReason: Record<ReportReason, number>;
};

export function summarizeReports(reports: readonly ModerationReportDto[]): ReportSummaryBreakdown {
  const byStatus: Record<ReportStatus, number> = {
    PENDING: 0,
    DISMISSED: 0,
    ACTION_TAKEN: 0,
  };
  const byTargetType: Record<ReportTargetType, number> = {
    POST: 0,
    COMMENT: 0,
    REEL: 0,
    STORY: 0,
    USER: 0,
    GROUP: 0,
    FANPAGE: 0,
    FANPAGE_PROMOTION: 0,
  };
  const byReason: Record<ReportReason, number> = {
    SPAM: 0,
    HARASSMENT: 0,
    HATE_SPEECH: 0,
    NUDITY: 0,
    VIOLENCE: 0,
    MISINFORMATION: 0,
    OTHER: 0,
  };
  for (const report of reports) {
    byStatus[report.status] += 1;
    byTargetType[report.targetType] += 1;
    byReason[report.reason] += 1;
  }
  return {
    total: reports.length,
    byStatus,
    byTargetType,
    byReason,
  };
}

export type AuditSummaryBreakdown = {
  total: number;
  byOutcome: {
    SUCCESS: number;
    DENIED: number;
    FAILED: number;
    OTHER: number;
  };
  byAction: Record<string, number>;
};

export function summarizeAuditLogs(logs: readonly AdminAuditLogDto[]): AuditSummaryBreakdown {
  const byOutcome = { SUCCESS: 0, DENIED: 0, FAILED: 0, OTHER: 0 };
  const byAction: Record<string, number> = {};
  for (const entry of logs) {
    if (entry.outcome === "SUCCESS" || entry.outcome === "DENIED" || entry.outcome === "FAILED") {
      byOutcome[entry.outcome] += 1;
    } else {
      byOutcome.OTHER += 1;
    }
    byAction[entry.action] = (byAction[entry.action] ?? 0) + 1;
  }
  return {
    total: logs.length,
    byOutcome,
    byAction,
  };
}

export type AdminChartWindowInfo = {
  loaded: number;
  total: number;
  truncated: boolean;
};

export function buildChartWindowInfo(
  loaded: number,
  total: number | null,
): AdminChartWindowInfo | undefined {
  if (total === null || total < 0 || loaded < 0) {
    return undefined;
  }
  return {
    loaded,
    total,
    truncated: total > loaded,
  };
}

export function canGoToPreviousPage(page: number): boolean {
  return page > 0;
}

export function canGoToNextPage(page: number, totalPages: number, last: boolean): boolean {
  return !last && page + 1 < totalPages;
}

export function resolveClampedPage(
  currentPage: number,
  contentLength: number,
  totalPages: number,
): number {
  if (contentLength === 0 && currentPage > 0) {
    return totalPages > 0 ? Math.min(currentPage - 1, totalPages - 1) : 0;
  }
  return currentPage;
}

type ErrorLike = {
  status?: number;
  code?: string;
  message?: string;
};

function asErrorLike(cause: unknown): ErrorLike {
  if (typeof cause === "object" && cause !== null) {
    return cause as ErrorLike;
  }
  return { message: typeof cause === "string" ? cause : undefined };
}

export function mapAdminError(cause: unknown, locale: Locale = "vi"): string {
  const err = asErrorLike(cause);
  const status = err.status;
  const code = (err.code ?? "").toUpperCase();
  const rawMessage = typeof err.message === "string" ? err.message.trim() : "";

  if (status === 403 || code === "PERMISSION_DENIED") {
    return locale === "en"
      ? "System ADMIN permission is required for this action."
      : "Cần quyền Quản trị hệ thống (System ADMIN) để thực hiện thao tác này.";
  }

  if (code === "CANNOT_BAN_SELF") {
    return locale === "en"
      ? "Admins cannot ban their own account."
      : "Quản trị viên không thể tự khóa tài khoản của chính mình.";
  }

  if (code === "REPORT_ALREADY_RESOLVED") {
    return locale === "en"
      ? "This report has already been resolved."
      : "Báo cáo này đã được xử lý trước đó.";
  }

  if (code === "ACCOUNT_ALREADY_BANNED") {
    return locale === "en"
      ? "This account is already banned."
      : "Tài khoản này hiện đã bị khóa.";
  }

  if (code === "ACCOUNT_NOT_BANNED") {
    return locale === "en"
      ? "This account is not banned."
      : "Tài khoản này hiện chưa bị khóa.";
  }

  if (code === "PHONE_ALREADY_IN_USE") {
    return locale === "en"
      ? "Cannot unban: the phone number is already used by another active account."
      : "Không thể mở khóa: số điện thoại đang được tài khoản khác sử dụng.";
  }

  if (status === 404) {
    return locale === "en"
      ? "Requested report or account was not found."
      : "Không tìm thấy báo cáo hoặc tài khoản được yêu cầu.";
  }

  const fallback =
    locale === "en"
      ? "Administrative request failed. Please verify the inputs and try again."
      : "Thao tác quản trị thất bại. Vui lòng kiểm tra thông tin và thử lại.";

  if (rawMessage) {
    return sanitizeUiError({ status, message: rawMessage }, fallback, locale);
  }

  return fallback;
}
