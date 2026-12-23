"use client";

import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { useSystemAdminAccess } from "./system-admin-access";

export function FanpageAdminNavItem({
  active,
  label,
}: {
  active: boolean;
  label: string;
}) {
  const { authorized } = useSystemAdminAccess();
  if (!authorized) return null;
  return (
    <Link
      className={`nav-item social-nav-link no-underline ${active ? "active" : ""}`}
      href="/pages/verifications/admin"
      title={label}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      data-tab="fanpage-admin"
    >
      <ShieldCheck size={20} strokeWidth={active ? 2.1 : 1.75} className="shrink-0" style={active ? { color: "var(--accent-ink)" } : undefined} aria-hidden="true" />
      <span className="nav-label">{label}</span>
    </Link>
  );
}
