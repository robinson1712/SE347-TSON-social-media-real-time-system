import type { Metadata } from "next";
import { FanpageHub } from "@/components/fanpage-hub";

export const metadata: Metadata = {
  title: "Fanpage · VibeSocial",
};

export default function PagesHubRoute() {
  return <FanpageHub />;
}
