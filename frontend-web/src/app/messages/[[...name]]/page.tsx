export const metadata = { title: "Tin nhắn · VibeSocial" };
import "../messages.css";
import { decodeRoute } from "@/lib/route";
import { MessagesScreen } from "@/components/screens";

function firstParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ name?: string[] }>;
  searchParams?: Promise<{ tab?: string | string[]; fanpage?: string | string[] }>;
}) {
  const { name } = await params;
  const resolvedSearch = searchParams ? await searchParams : {};
  const value = decodeRoute(name?.join("/") || "");
  const initialTab = firstParam(resolvedSearch.tab) === "requests" ? "requests" : "chats";
  const initialFanpageId = firstParam(resolvedSearch.fanpage).trim();
  return (
    <MessagesScreen
      key={value}
      name={value}
      initialTab={initialTab}
      initialFanpageId={initialFanpageId}
    />
  );
}
