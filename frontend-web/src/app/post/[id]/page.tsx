import type { Metadata } from "next";
import { decodeRoute } from "@/lib/route";
import { PostDetail } from "@/components/post-detail";

export const metadata: Metadata = {
  title: "Bài viết · VibeSocial",
};

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <PostDetail id={decodeRoute(id)} />;
}
