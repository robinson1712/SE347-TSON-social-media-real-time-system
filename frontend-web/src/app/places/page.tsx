import { PlaceSearch } from "@/components/place-search";
import { cleanKeyword, parseFilters, parsePage } from "@/lib/place-search";

export const metadata = { title: "Tìm địa điểm · VibeSocial" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const keyword = cleanKeyword(first(params.q));
  const filters = parseFilters(params);
  return <PlaceSearch key={keyword} keyword={keyword} filters={filters}
    page={parsePage(first(params.page))} />;
}
