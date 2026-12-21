import type { EbayListingDetail, EbayListingSummary } from "./types";

/** Projects a full live eBay listing detail into the summary shape returned by list APIs. */
export function toListingSummary(detail: EbayListingDetail): EbayListingSummary {
  const {
    description: _description,
    condition: _condition,
    conditionId: _conditionId,
    conditionDescription: _conditionDescription,
    itemSpecifics: _itemSpecifics,
    imageUrls: _imageUrls,
    categoryPath: _categoryPath,
    hasVariations: _hasVariations,
    ...summary
  } = detail;
  return summary;
}
