import type { Metadata } from "next";
import { FanpageVerificationAdmin } from "@/components/fanpage-verification-admin";

export const metadata: Metadata = {
  title: "Duyệt xác minh Fanpage · VibeSocial",
};

export default function FanpageVerificationAdminRoute() {
  return <FanpageVerificationAdmin />;
}
