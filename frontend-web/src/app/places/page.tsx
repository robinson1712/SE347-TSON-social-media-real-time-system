import type { Metadata } from "next";
import { PlaceDiscovery } from "@/components/place-discovery";

export const metadata: Metadata = {
  title: "Địa điểm · VibeSocial",
};

export default async function PlacesDiscoveryRoute({
  searchParams,
}: {
  searchParams?: Promise<{ category?: string | string[] }>;
}) {
  const params = searchParams ? await searchParams : undefined;
  const rawCategory = Array.isArray(params?.category) ? params?.category[0] : params?.category;
  const normalizedCategory = typeof rawCategory === "string" ? rawCategory.trim() : undefined;
  return (
    <PlaceDiscovery
      key={normalizedCategory || "all"}
      initialCategory={normalizedCategory}
    />
  );
}
