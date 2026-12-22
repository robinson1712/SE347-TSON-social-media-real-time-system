/* Presentation · comparison table · render structured facts from a comparison event. */

import Link from "next/link";
import type { ChatbotPlace } from "@/lib/chatbot-contract";
import type { resolveLocaleTools } from "@/lib/i18n";
import styles from "./assistant.module.css";

export function ComparisonTable({ places, t, numbers }: {
  places: ChatbotPlace[];
  t: ReturnType<typeof resolveLocaleTools>["t"];
  numbers: Intl.NumberFormat;
}) {
  if (!places.length) return null;
  // Build a row for every official attribute, including ones supplied by only one place.
  const attributes = new Map(places.flatMap(place => place.attributes.map(item => [item.attributeId, item.name] as const)));
  const format = (rating: number | null | undefined) => rating == null ? "—" : numbers.format(rating);
  const rows = [
    { key: "rating", label: t("assistant.rating"), values: places.map(place => format(place.rating)) },
    { key: "reviews", label: t("assistant.reviewCount"), values: places.map(place => numbers.format(place.reviewCount)) },
    ...Array.from(attributes, ([id, label]) => ({
      key: `attribute-${id}`, label,
      values: places.map(place => format(place.attributes.find(item => item.attributeId === id)?.averageScore)),
    })),
  ];

  return <div className={styles.tableScroll} tabIndex={0} role="region" aria-label={t("assistant.comparison")}>
    <table className={styles.table}>
      <caption>{t("assistant.comparison")}</caption>
      <thead><tr>
        <th scope="col">{t("assistant.criteria")}</th>
        {places.map(place => <th scope="col" key={place.placeId}><Link href={place.link}>{place.name}</Link></th>)}
      </tr></thead>
      <tbody>{rows.map(row => <tr key={row.key}>
        <th scope="row">{row.label}</th>
        {row.values.map((value, index) => <td key={places[index].placeId}>{value}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}
