"use client";

import { useEffect, useState, type ReactNode } from "react";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { api, ApiError, SessionChangedError } from "@/lib/api-client";
import {
  label,
  lastDayOf,
  rangeQuery,
  rows,
  type AccountStats,
  type ContentStats,
  type CountMap,
  type DashboardFilters,
  type ReportStats,
} from "@/lib/admin-dashboard";
import { useSocial } from "./social-provider";
import { Button } from "./ui/button";

type Section<T> = { state: "loading" } | { state: "ready"; data: T } | { state: "error"; message: string } | { state: "forbidden" };

const EMPTY_FILTERS: DashboardFilters = { fromDate: "", toDate: "", categoryId: "" };

/** PB-49: Admin dashboard. Each block loads on its own, so one failing service never shows fake zeros elsewhere. */
export function AdminDashboard() {
  const { session } = useSocial();
  return <AdminDashboardContent key={session?.accountId ?? ""} />;
}

function AdminDashboardContent() {
  const { reportSessionInterruption } = useSocial();
  const [draft, setDraft] = useState<DashboardFilters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<DashboardFilters>(EMPTY_FILTERS);
  const [reload, setReload] = useState(0);
  const [filterError, setFilterError] = useState("");
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [content, setContent] = useState<Section<ContentStats>>({ state: "loading" });
  const [reports, setReports] = useState<Section<ReportStats>>({ state: "loading" });
  const [accounts, setAccounts] = useState<Section<AccountStats>>({ state: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    void api.request<{ id: string; name: string }[]>("/api/categories", { signal: controller.signal })
      .then(list => { if (!controller.signal.aborted) setCategories(Array.isArray(list) ? list : []); })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const range = rangeQuery(applied);
    if ("error" in range) return;
    const controller = new AbortController();
    const withCategory = range.query;
    const withoutCategory = rangeQuery({ ...applied, categoryId: "" });
    const plain = "query" in withoutCategory ? withoutCategory.query : "";
    const load = <T,>(path: string, set: (section: Section<T>) => void) => {
      set({ state: "loading" });
      void api.request<T>(path, { signal: controller.signal })
        .then(data => { if (!controller.signal.aborted) set({ state: "ready", data }); })
        .catch(failure => {
          if (controller.signal.aborted) return;
          if (failure instanceof SessionChangedError) { reportSessionInterruption(); return; }
          if (failure instanceof ApiError && failure.status === 403) { set({ state: "forbidden" }); return; }
          set({ state: "error", message: failure instanceof Error ? failure.message : "Không lấy được số liệu." });
        });
    };
    load<ContentStats>(`/api/posts/admin/stats${withCategory ? `?${withCategory}` : ""}`, setContent);
    load<ReportStats>(`/api/moderation/admin/stats${plain ? `?${plain}` : ""}`, setReports);
    load<AccountStats>(`/api/auth/admin/stats${plain ? `?${plain}` : ""}`, setAccounts);
    return () => controller.abort();
  }, [applied, reload, reportSessionInterruption]);

  const forbidden = [content, reports, accounts].every(section => section.state === "forbidden");
  if (forbidden) {
    return (
      <div className="flex items-center gap-2 rounded-xl border p-6 text-sm" role="alert">
        <ShieldAlert className="size-5" /> Chỉ quản trị viên được xem bảng điều khiển này.
      </div>
    );
  }

  const apply = () => {
    const range = rangeQuery(draft);
    if ("error" in range) { setFilterError(range.error); return; }
    setFilterError("");
    setApplied(draft);
    setReload(value => value + 1);
  };

  return (
    <div className="space-y-6">
      <form className="flex flex-wrap items-end gap-3 rounded-xl border p-4" onSubmit={event => { event.preventDefault(); apply(); }}>
        <label className="grid gap-1 text-sm">Từ ngày
          <input type="date" className="rounded-md border px-2 py-1" value={draft.fromDate}
            onChange={event => setDraft({ ...draft, fromDate: event.target.value })} />
        </label>
        <label className="grid gap-1 text-sm">Đến ngày
          <input type="date" className="rounded-md border px-2 py-1" value={draft.toDate}
            onChange={event => setDraft({ ...draft, toDate: event.target.value })} />
        </label>
        <label className="grid gap-1 text-sm">Danh mục
          <select className="rounded-md border px-2 py-1" value={draft.categoryId}
            onChange={event => setDraft({ ...draft, categoryId: event.target.value })}>
            <option value="">Tất cả</option>
            {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </label>
        <Button type="submit">Áp dụng</Button>
        <Button type="button" variant="outline" onClick={() => { setDraft(EMPTY_FILTERS); setFilterError(""); setApplied(EMPTY_FILTERS); setReload(value => value + 1); }}>
          Đặt lại
        </Button>
        <Button type="button" variant="ghost" aria-label="Tải lại" onClick={() => setReload(value => value + 1)}>
          <RefreshCw className="size-4" />
        </Button>
        {filterError && <p className="w-full text-sm text-destructive" role="alert">{filterError}</p>}
        <p className="w-full text-xs text-muted-foreground">
          Khoảng thời gian tính theo ngày (bao gồm cả hai đầu). Danh mục áp dụng cho địa điểm, đề xuất và bài gắn địa điểm;
          báo cáo và tài khoản không theo danh mục.
        </p>
      </form>

      <Block title="Địa điểm, đề xuất & bài viết" section={content} empty={data =>
        data.places.cumulative.total + data.proposals.total + data.posts.publishedTotal + data.posts.pending + data.posts.discarded + data.posts.removed === 0}>
        {data => (
          <div className="grid gap-4 md:grid-cols-2">
            <Card title={`Địa điểm tạo trong kỳ (${data.places.total})`} note="Trạng thái hiện tại của các địa điểm tạo trong khoảng đã chọn">
              <Counts map={data.places.byRecordStatus} />
              <Counts map={data.places.byBusinessStatus} />
            </Card>
            <Card title={`Địa điểm lũy kế (${data.places.cumulative.total})`}
              note={`Không theo ngày bắt đầu: trạng thái hiện tại của mọi địa điểm tạo đến hết ${lastDayOf(data.to)}`}>
              <Counts map={data.places.cumulative.byRecordStatus} />
              <Counts map={data.places.cumulative.byBusinessStatus} />
            </Card>
            <Card title={`Đề xuất địa điểm (${data.proposals.total})`}><Counts map={data.proposals.byStatus} /></Card>
            <Card title={`Bài đã xuất bản (${data.posts.publishedTotal})`}><Counts map={data.posts.published} /></Card>
            <Card title="Bài chưa/không xuất bản" note="Không cộng vào số đã xuất bản">
              <Counts map={{ "Đang chờ": data.posts.pending, "Đã hủy": data.posts.discarded, "Đã gỡ/xóa": data.posts.removed }} />
            </Card>
          </div>
        )}
      </Block>

      <Block title="Báo cáo vi phạm" section={reports} empty={data => data.total === 0}>
        {data => (
          <div className="grid gap-4 md:grid-cols-3">
            <Card title={`Theo trạng thái (${data.total})`}><Counts map={data.byStatus} /></Card>
            <Card title="Theo lý do"><Counts map={data.byReason} /></Card>
            <Card title="Theo đối tượng"><Counts map={data.byTargetType} /></Card>
          </div>
        )}
      </Block>

      <Block title="Tài khoản" section={accounts} empty={data => data.cumulative.total === 0}>
        {data => (
          <div className="grid gap-4 md:grid-cols-2">
            <Card title={`Đăng ký trong kỳ (${data.total})`} note="Trạng thái hiện tại của các tài khoản đăng ký trong khoảng đã chọn">
              <Counts map={data.byStatus} />
            </Card>
            <Card title={`Tài khoản lũy kế (${data.cumulative.total})`}
              note={`Không theo ngày bắt đầu: trạng thái hiện tại của mọi tài khoản đăng ký đến hết ${lastDayOf(data.to)}`}>
              <Counts map={data.cumulative.byStatus} />
            </Card>
          </div>
        )}
      </Block>
    </div>
  );
}

function Block<T>({ title, section, empty, children }: {
  title: string; section: Section<T>; empty: (data: T) => boolean; children: (data: T) => ReactNode;
}) {
  return (
    <section className="space-y-3" aria-busy={section.state === "loading"}>
      <h2 className="text-lg font-semibold">{title}</h2>
      {section.state === "loading" && <p className="text-sm text-muted-foreground">Đang tải số liệu…</p>}
      {section.state === "forbidden" && <p className="text-sm" role="alert">Bạn không có quyền xem số liệu này.</p>}
      {section.state === "error" && (
        <p className="text-sm text-destructive" role="alert">Không lấy được số liệu: {section.message}</p>
      )}
      {section.state === "ready" && (empty(section.data)
        ? <p className="text-sm text-muted-foreground">Chưa có dữ liệu trong khoảng đã chọn.</p>
        : children(section.data))}
    </section>
  );
}

function Card({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <div className="space-y-2 rounded-xl border p-4">
      <h3 className="font-medium">{title}</h3>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {children}
    </div>
  );
}

function Counts({ map }: { map: CountMap }) {
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
      {rows(map).map(([key, value]) => (
        <div key={key} className="contents">
          <dt>{label(key)}</dt>
          <dd className="text-right tabular-nums">{value.toLocaleString("vi-VN")}</dd>
        </div>
      ))}
    </dl>
  );
}
