import { z } from "zod";
import { conditionGrades } from "@/features/condition/types";
import { photoRoles } from "@/features/photos/types";
import { listingDraftSchema } from "@/lib/schemas";
import {
  PUBLIC_SHARE_PHOTO_LIMITS,
  publicSharePlatforms,
  type PublicSharePlatform,
} from "./limits";

const PUBLIC_SHARE_TOKEN_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizePublicShareToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const token = value.trim().toLowerCase();
  return PUBLIC_SHARE_TOKEN_PATTERN.test(token) ? token : null;
}

export function parsePublicSharePlatform(value: unknown): PublicSharePlatform | null {
  if (typeof value !== "string") return null;
  const platform = value.trim().toLowerCase();
  return (publicSharePlatforms as readonly string[]).includes(platform)
    ? (platform as PublicSharePlatform)
    : null;
}

export const publicSharePhotoRoleSchema = z.enum(photoRoles);

export type PublicSharePhotoRole = z.infer<typeof publicSharePhotoRoleSchema>;

/**
 * Gallery-selected photo row returned by `get_public_item_share`. Photos are
 * already selected and ordered in SQL (stock first, then seller, capped at 10)
 * and never include storage paths. Unknown keys are stripped.
 */
export const publicSharePhotoRowSchema = z.object({
  id: z.string().min(1),
  role: publicSharePhotoRoleSchema,
  kind: z.enum(["stock", "user"]),
  sortOrder: z.number().int(),
});

export type PublicSharePhotoRow = z.infer<typeof publicSharePhotoRowSchema>;

const legacyStringArraySchema = z.preprocess(
  (value) =>
    Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === "string")
      : [],
  z.array(z.string()),
);

/**
 * Public listing shape: the official listing draft schema minus provider
 * `source` metadata, with unknown nested fields stripped by Zod's default
 * object behavior.
 */
const publicShareListingSchema = listingDraftSchema.omit({ source: true });

export const publicShareItemSchema = z.object({
  title: z.string().min(1),
  sku: z.string(),
  brand: z.string(),
  model: z.string(),
  category: z.string(),
  description: z.string(),
  // Only finished items are publicly shareable; reject other states defensively.
  status: z.enum(["ready", "listed", "sold"]),
  conditionGrade: z.enum(conditionGrades),
  conditionScore: z.number().int().min(1).max(10),
  conditionSummary: z.string(),
  defects: legacyStringArraySchema,
  quantity: z.number().int().positive(),
  tags: legacyStringArraySchema,
  // Malformed legacy listing JSONB must not take down the whole share.
  listing: publicShareListingSchema.nullable().catch(null),
  listingPriceCents: z.number().int().nonnegative().nullable(),
  currency: z.string().min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const publicShareRpcPayloadSchema = z.object({
  item: publicShareItemSchema,
  photos: z.array(publicSharePhotoRowSchema).max(10),
});

export type PublicShareRpcPayload = z.infer<typeof publicShareRpcPayloadSchema>;

/**
 * Validates the `get_public_item_share` RPC response. Unknown keys are stripped
 * so internal item/photo fields (including storage paths) can never leak into a
 * public payload.
 */
export function parsePublicShareRpcPayload(raw: unknown): PublicShareRpcPayload | null {
  const parsed = publicShareRpcPayloadSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function publicSharePhotoUrl(
  origin: string,
  token: string,
  platform: PublicSharePlatform,
  photoId: string,
): string {
  const base = origin.replace(/\/+$/, "");
  return `${base}/api/public/share/${encodeURIComponent(token)}/${platform}/photos/${encodeURIComponent(photoId)}`;
}

export function buildPublicSharePayload(
  record: PublicShareRpcPayload,
  options: {
    platform: PublicSharePlatform;
    token: string;
    origin: string;
    generatedAt?: string;
  },
) {
  const photoLimit = PUBLIC_SHARE_PHOTO_LIMITS[options.platform];
  // SQL already selects and caps the gallery; slicing is a defensive guard.
  const selected = record.photos.slice(0, photoLimit);
  return {
    formatVersion: 1 as const,
    platform: options.platform,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    publicUrl: `${options.origin.replace(/\/+$/, "")}/api/public/share/${encodeURIComponent(options.token)}/${options.platform}`,
    photoLimit,
    photoCount: selected.length,
    item: record.item,
    photos: selected.map((photo) => ({
      url: publicSharePhotoUrl(options.origin, options.token, options.platform, photo.id),
      kind: photo.kind,
      role: photo.role,
      sortOrder: photo.sortOrder,
    })),
  };
}
