export const metadata = { title: "Địa điểm · VibeSocial" };

import { decodeRoute } from "@/lib/route";
import { PlaceDetail } from "@/components/place-detail";

function firstNonBlankParam(value?: string | string[]): string | undefined {
  const candidates = Array.isArray(value) ? value : [value];
  for (const item of candidates) {
    if (typeof item === "string" && item.trim()) {
      return item.trim();
    }
  }
  return undefined;
}

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ actingFanpageId?: string | string[] }>;
}) {
  const [{ id }, query] = await Promise.all([
    params,
    searchParams ?? Promise.resolve(undefined),
  ]);
  const decodedId = decodeRoute(id);
  const initialActingFanpageId = firstNonBlankParam(query?.actingFanpageId);
  return (
    <PlaceDetail
      key={decodedId}
      id={decodedId}
      initialActingFanpageId={initialActingFanpageId}
    />
  );
}
