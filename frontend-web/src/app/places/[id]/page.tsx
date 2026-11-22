import { PlaceDetail } from "@/components/place-detail";

export const metadata = { title: "Địa điểm · VibeSocial" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PlaceDetail id={id} />;
}
