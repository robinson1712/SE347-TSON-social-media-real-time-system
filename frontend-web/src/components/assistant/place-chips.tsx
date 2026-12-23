/* Presentation · place results · link structured discovery results to place pages. */

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { ChatbotPlace } from "@/lib/chatbot-contract";
import type { resolveLocaleTools } from "@/lib/i18n";
import { categoryDisplayName } from "@/lib/place-contract";
import styles from "./assistant.module.css";

type LocaleTools = ReturnType<typeof resolveLocaleTools>;

export function PlaceChips({ places, locale, t, numbers }: Pick<LocaleTools, "locale" | "t"> & {
  places: ChatbotPlace[];
  numbers: Intl.NumberFormat;
}) {
  if (!places.length) return null;
  return <ul className={styles.places} aria-label={t("assistant.places")}>
    {places.map(place => {
      const category = place.categoryId ? categoryDisplayName(place.categoryId, locale) : null;
      // Prefer the catalog area for a short label and use the address when it is missing.
      const location = [category, place.area?.name || place.address].filter(Boolean).join(" · ");
      const distance = place.distanceMeters;
      const formattedDistance = distance === undefined ? null : distance < 1000
        ? `${numbers.format(distance)} m`
        : `${numbers.format(distance / 1000)} km`;
      return <li key={place.placeId}>
        <Link className={styles.place} href={place.link}>
          <strong>{place.name}<ArrowUpRight size={15} aria-hidden="true" /></strong>
          {location && <span className={styles.meta}>{location}</span>}
          {formattedDistance && <span className={styles.meta}>
            {locale === "vi" ? `cách ${formattedDistance}` : `${formattedDistance} away`}
          </span>}
          <span className={styles.meta}>
            {place.rating === null ? t("assistant.noRating") : `${numbers.format(place.rating)} ★`}
            {" · "}{t("assistant.reviews", { count: numbers.format(place.reviewCount) })}
          </span>
        </Link>
      </li>;
    })}
  </ul>;
}
