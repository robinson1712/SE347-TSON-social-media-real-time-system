import type { Metadata } from "next";
import { FanpageDetail } from "@/components/fanpage-detail";
import { decodeRoute } from "@/lib/route";

export const metadata: Metadata = {
  title: "Fanpage · VibeSocial",
};

export default async function FanpageDetailRoute({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const decodedId = decodeRoute(id);
  return <FanpageDetail key={decodedId} id={decodedId} />;
}
