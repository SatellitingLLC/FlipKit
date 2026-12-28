export const publicSharePlatforms = ["ebay", "facebook"] as const;

export type PublicSharePlatform = (typeof publicSharePlatforms)[number];

/**
 * Both eBay and Facebook cap free-item photo galleries at 10 images.
 * Seller photos get priority (up to 10) and stock photos fill the remaining
 * slots, capped at least(8, 10 - seller_count).
 */
export const PUBLIC_SHARE_PHOTO_LIMITS: Record<PublicSharePlatform, number> = {
  ebay: 10,
  facebook: 10,
};

export const PUBLIC_SHARE_PHOTO_LIMIT = Math.min(
  ...Object.values(PUBLIC_SHARE_PHOTO_LIMITS),
);
