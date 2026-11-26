package com.socialapp.fanpage.verification;

import java.util.EnumSet;
import java.util.Set;

/** PB-31 value types for Fanpage verification by branch (Place). */
public final class VerificationModel {
    private VerificationModel() {
    }

    /** PENDING never grants anything; CONFLICT marks an application for an already-official Place (AC4). */
    public enum VerificationStatus { PENDING, APPROVED, REJECTED, CONFLICT }

    /** Photo proof attached to a request. */
    public enum EvidenceKind { SPACE, MENU, CATALOG }

    /**
     * AC5: evidence required per Place sector. Café and Restaurant/Food need the space and
     * the menu; a Fashion Store needs the space and its catalog/products.
     */
    public enum BusinessSector {
        CAFE_FOOD(EnumSet.of(EvidenceKind.SPACE, EvidenceKind.MENU)),
        FASHION(EnumSet.of(EvidenceKind.SPACE, EvidenceKind.CATALOG));

        private final Set<EvidenceKind> required;

        BusinessSector(Set<EvidenceKind> required) {
            this.required = required;
        }

        public Set<EvidenceKind> required() {
            return required;
        }

        /** Maps the Place primary category seeded by post-service (V3) to its sector. */
        public static BusinessSector ofCategory(String categoryId) {
            if (categoryId == null) return null;
            return switch (categoryId) {
                case "cafe", "restaurant-food" -> CAFE_FOOD;
                case "fashion-store" -> FASHION;
                default -> null;
            };
        }
    }
}
