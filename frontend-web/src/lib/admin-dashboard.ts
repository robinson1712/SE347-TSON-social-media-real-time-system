/** PB-49: shapes and pure helpers for the Admin dashboard (kept free of React for unit tests). */

export type CountMap = Record<string, number>;

export type ContentStats = {
  from: string;
  to: string;
  categoryId: string | null;
  /** total/by*: Places created in the window. cumulative: current status of all Places created before `to`. */
  places: {
    total: number;
    byRecordStatus: CountMap;
    byBusinessStatus: CountMap;
    cumulative: { total: number; byRecordStatus: CountMap; byBusinessStatus: CountMap };
  };
  proposals: { total: number; byStatus: CountMap };
  posts: { publishedTotal: number; published: CountMap; pending: number; discarded: number; removed: number };
};

export type ReportStats = {
  from: string;
  to: string;
  total: number;
  byStatus: CountMap;
  byReason: CountMap;
  byTargetType: CountMap;
};

/** total/byStatus: accounts registered in the window. cumulative: current status of all accounts registered before `to`. */
export type AccountStats = {
  from: string;
  to: string;
  total: number;
  byStatus: CountMap;
  cumulative: { total: number; byStatus: CountMap };
};

export type DashboardFilters = { fromDate: string; toDate: string; categoryId: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Turns the date inputs (local calendar days, both inclusive) into the half-open UTC range the
 * APIs expect. Returns an error message instead when the range is invalid.
 */
export function rangeQuery(filters: DashboardFilters, timeZoneOffsetMinutes = new Date().getTimezoneOffset()):
  { query: string } | { error: string } {
  const params = new URLSearchParams();
  let from: number | null = null;
  let to: number | null = null;
  if (filters.fromDate) {
    if (!DATE.test(filters.fromDate)) return { error: "Ngày bắt đầu không hợp lệ." };
    from = localMidnight(filters.fromDate, timeZoneOffsetMinutes);
    params.set("from", new Date(from).toISOString());
  }
  if (filters.toDate) {
    if (!DATE.test(filters.toDate)) return { error: "Ngày kết thúc không hợp lệ." };
    to = localMidnight(filters.toDate, timeZoneOffsetMinutes) + 24 * 60 * 60 * 1000;
    params.set("to", new Date(to).toISOString());
  }
  if (from !== null && to !== null && from >= to) return { error: "Ngày bắt đầu phải trước hoặc bằng ngày kết thúc." };
  if (filters.categoryId) params.set("categoryId", filters.categoryId);
  return { query: params.toString() };
}

function localMidnight(day: string, offsetMinutes: number): number {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d) + offsetMinutes * 60 * 1000;
}

/** Last day covered by the half-open range ending at `to`, as the dashboard shows it (dd/mm/yyyy). */
export function lastDayOf(to: string, timeZone?: string): string {
  return new Date(Date.parse(to) - 1).toLocaleDateString("vi-VN", timeZone ? { timeZone } : undefined);
}

export const LABELS: Record<string, string> = {
  ACTIVE: "Đang hoạt động",
  MERGED: "Đã gộp",
  ARCHIVED: "Lưu trữ",
  TEMPORARILY_CLOSED: "Tạm đóng",
  PERMANENTLY_CLOSED: "Đóng vĩnh viễn",
  RELOCATED: "Đã chuyển địa chỉ",
  PENDING: "Chờ xử lý",
  APPROVED: "Đã duyệt",
  REJECTED: "Từ chối",
  SHARE: "SHARE",
  REVIEW: "REVIEW",
  LEGACY: "Bài thường",
  DISMISSED: "Bỏ qua",
  ACTION_TAKEN: "Đã xử lý",
  BANNED: "Bị khóa",
  SPAM: "Spam",
  HARASSMENT: "Quấy rối",
  HATE_SPEECH: "Thù ghét",
  NUDITY: "Khỏa thân",
  VIOLENCE: "Bạo lực",
  MISINFORMATION: "Sai sự thật",
  OTHER: "Khác",
  POST: "Bài viết",
  COMMENT: "Bình luận",
  USER: "Người dùng",
  FANPAGE: "Fanpage",
  REEL: "Reel (cũ)",
  STORY: "Story (cũ)",
  GROUP: "Nhóm (cũ)",
};

export const label = (key: string) => LABELS[key] ?? key;

/** Entries to show: legacy-only keys are hidden while they are zero. */
export function rows(map: CountMap | undefined): [string, number][] {
  const legacy = new Set(["REEL", "STORY", "GROUP"]);
  return Object.entries(map ?? {}).filter(([key, value]) => !(legacy.has(key) && value === 0));
}

/**
 * Roles claimed in a JWT access token, for showing Admin navigation only. The server still answers
 * 401/403 on every Admin API, so a forged or stale token can never reveal any data.
 */
export function rolesFromToken(accessToken: string | undefined | null): string[] {
  const payload = accessToken?.split(".")[1];
  if (!payload) return [];
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "=")));
    return Array.isArray(json?.roles) ? json.roles.filter((role: unknown): role is string => typeof role === "string") : [];
  } catch {
    return [];
  }
}
