import { AdminDashboard } from "@/components/admin-dashboard";

export const dynamic = "force-dynamic";
export const metadata = { title: "Bảng điều khiển quản trị · VibeSocial" };

export default function Page() {
  return <AdminDashboard />;
}
