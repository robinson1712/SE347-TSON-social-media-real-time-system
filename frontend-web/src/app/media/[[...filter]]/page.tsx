import { redirect } from "next/navigation";
import { decodeRoute } from "@/lib/route";

export default async function Page({
  params,
}: {
  params: Promise<{ filter?: string[] }>;
}) {
  const { filter } = await params;
  // Stories were removed from the SE214 P0 scope; the old media/stories link lands on the feed.
  redirect(decodeRoute(filter?.join("/") || "") === "stories" ? "/" : "/notifications");
}
