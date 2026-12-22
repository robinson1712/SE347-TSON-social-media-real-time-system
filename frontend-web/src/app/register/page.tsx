import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
  title: "Đăng ký · VibeSocial",
  description: "Tạo tài khoản VibeSocial mới.",
};

export default function RegisterRedirectPage() {
  redirect("/login?mode=register");
}
