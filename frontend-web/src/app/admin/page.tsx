import type { Metadata } from "next";
import { AdminDashboard } from "@/components/admin-dashboard";

export const metadata: Metadata = {
  title: "Dashboard quản trị nâng cao · VibeSocial",
};

export default function AdminDashboardRoute() {
  return <AdminDashboard />;
}
