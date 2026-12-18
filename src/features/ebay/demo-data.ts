import type {
  EbayListingDetail,
  EbayListingPatch,
  ListingRevisionProposal,
} from "./types";

type DemoSeed = {
  detail: EbayListingDetail;
  suggestion: ListingRevisionProposal;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function iso(now: Date, offsetDays: number): string {
  return new Date(now.getTime() + offsetDays * DAY_MS).toISOString();
}

function baseListing(
  now: Date,
  input: Omit<
    EbayListingDetail,
    | "currency"
    | "quantity"
    | "quantityAvailable"
    | "quantitySold"
    | "watchCount"
    | "status"
  > & { watchCount?: number },
): EbayListingDetail {
  return {
    ...input,
    currency: "USD",
    quantity: 1,
    quantityAvailable: 1,
    quantitySold: 0,
    watchCount: input.watchCount ?? 0,
    status: "active",
  };
}

const STRUCTURED_RETURNS =
  "Returns: 30-day returns accepted. Buyer pays return shipping unless the item arrives not as described.";

export function createDemoEbaySeeds(now: Date = new Date()): DemoSeed[] {
  return [
    {
      detail: baseListing(now, {
        id: "204800000101",
        title: "Vintage Levis 501 Denim Jeans 34x32",
        priceCents: 4800,
        imageUrl: null,
        imageUrls: [],
        listingUrl: null,
        format: "fixed_price",
        startTime: iso(now, -6),
        endTime: iso(now, 24),
        timeLeft: "P24D",
        sku: "LEVI-501-3432",
        origin: "external",
        management: "trading_api",
        categoryId: "11483",
        categoryName: "Men's Jeans",
        categoryPath: "Clothing, Shoes & Accessories > Men > Men's Clothing > Jeans",
        description:
          "Vintage Levis 501 jeans. Size 34x32. Good used condition with normal wear. Button fly. Please see pictures for details. No returns.",
        condition: "Pre-owned",
        conditionId: 3000,
        conditionDescription: "",
        itemSpecifics: [
          { name: "Brand", value: "Levis" },
          { name: "Size", value: "34" },
          { name: "Inseam", value: "32" },
        ],
        hasVariations: false,
        watchCount: 4,
      }),
      suggestion: {
        title: "Vintage Levi's 501 Button-Fly Denim Jeans — 34×32, Medium Wash",
        description: `Classic Levi's 501 straight-leg jeans in a versatile medium-indigo wash. A dependable everyday pair with the iconic button fly and a broken-in feel.

CONDITION
Good pre-owned condition with normal wash and wear. No rips, stains, or repairs noted beyond everyday fading. Please review the photos for exact measurements and finish.

DETAILS
• Brand: Levi's
• Model: 501
• Size: 34 waist / 32 inseam
• Closure: Button fly
• Style: Straight leg
• Color: Medium blue denim

SHIPPING
Ships folded and protected inside a poly mailer, typically within 2 business days. ${STRUCTURED_RETURNS}

Please message with any questions before purchase.`,
        conditionDescription:
          "Good pre-owned condition with normal wash and wear. No rips, stains, or repairs noted beyond everyday fading.",
        itemSpecifics: [
          { name: "Brand", value: "Levi's" },
          { name: "Model", value: "501" },
          { name: "Size", value: "34" },
          { name: "Inseam", value: "32" },
          { name: "Closure", value: "Button fly" },
          { name: "Style", value: "Straight leg" },
          { name: "Color", value: "Medium blue" },
          { name: "Department", value: "Men" },
        ],
        keywords: [
          "levis 501",
          "vintage jeans",
          "button fly",
          "34x32 denim",
          "straight leg",
        ],
        summary:
          "Leads with the recognizable 501 model and button-fly detail, structures condition and measurements, and expands item specifics for search.",
      },
    },
    {
      detail: baseListing(now, {
        id: "204800000102",
        title: "Mid Century Ceramic Table Lamp Working",
        priceCents: 7200,
        imageUrl: "/samples/lamp.jpg",
        imageUrls: ["/samples/lamp.jpg"],
        listingUrl: null,
        format: "fixed_price",
        startTime: iso(now, -4),
        endTime: iso(now, 26),
        timeLeft: "P26D",
        sku: "MIDCENT-LAMP-01",
        origin: "external",
        management: "trading_api",
        categoryId: "112581",
        categoryName: "Lamps",
        categoryPath: "Home & Garden > Lamps, Lighting & Ceiling Fans > Lamps",
        description:
          "mid century lamp works good. ceramic base with linen shade. small chip on back of base. cord and switch work. no returns.",
        condition: "Pre-owned",
        conditionId: 3000,
        conditionDescription: "Works; small chip on back of base",
        itemSpecifics: [
          { name: "Type", value: "Table Lamp" },
          { name: "Color", value: "Cream" },
        ],
        hasVariations: false,
        watchCount: 9,
      }),
      suggestion: {
        title: "Mid-Century Ceramic Table Lamp with Linen Shade — Working",
        description: `Warm mid-century style table lamp with a rounded ceramic base and a textured linen drum shade. A ready-to-style accent for a bedside table, reading nook, or living room console.

CONDITION
Pre-owned and fully working. The ceramic base has a small glaze chip on the back; the shade shows faint age toning. The socket, switch, and cord are in working order. Please review the photos for the exact scale and finish.

DETAILS
• Type: Table lamp
• Style: Mid-century modern
• Material: Ceramic base, linen shade
• Color: Cream / sand
• Power: Corded electric
• Working: Yes

SHIPPING
Detached shade (where possible) and base are wrapped separately, then double-boxed with cushioning and shipped with tracking. ${STRUCTURED_RETURNS}

Please message with questions before purchase.`,
        conditionDescription:
          "Pre-owned and working. Small glaze chip on the back of the ceramic base and faint age toning on the linen shade. Socket, switch, and cord function properly.",
        itemSpecifics: [
          { name: "Type", value: "Table Lamp" },
          { name: "Style", value: "Mid-Century Modern" },
          { name: "Material", value: "Ceramic, linen" },
          { name: "Color", value: "Cream / sand" },
          { name: "Power Source", value: "Corded electric" },
          { name: "Features", value: "Working, linen shade included" },
        ],
        keywords: [
          "mid century lamp",
          "ceramic table lamp",
          "linen shade",
          "vintage lighting",
        ],
        summary:
          "Clarifies working condition and the rear glaze chip, adds structured style and material specifics, and rewrites the rough note into a scannable listing.",
      },
    },
    {
      detail: baseListing(now, {
        id: "204800000103",
        title: "Nikon FG 20 Camera Body Only Untested",
        priceCents: 11900,
        imageUrl: "/samples/camera.jpg",
        imageUrls: ["/samples/camera.jpg"],
        listingUrl: null,
        format: "fixed_price",
        startTime: iso(now, -3),
        endTime: iso(now, 27),
        timeLeft: "P27D",
        sku: "NIKON-FG20-BODY",
        origin: "external",
        management: "trading_api",
        categoryId: "15230",
        categoryName: "Film Cameras",
        categoryPath: "Cameras & Photo > Film Cameras",
        description:
          "Nikon FG 20 camera body. untested no lens as is. sold for parts. balsam looks ok but no battery to test. no returns.",
        condition: "For parts or not working",
        conditionId: 7000,
        conditionDescription: "Untested — no lens, sold as-is",
        itemSpecifics: [
          { name: "Brand", value: "Nikon" },
          { name: "Type", value: "Film camera" },
        ],
        hasVariations: false,
        watchCount: 6,
      }),
      suggestion: {
        title: "Nikon FG-20 35mm Film Camera Body Only — Untested, As-Is",
        description: `Nikon FG-20 35mm film camera body offered as-is for parts, repair, or a confident tinkerer. No lens is included.

CONDITION
Untested — no battery was available, so shutter speeds, meter, and film advance have not been verified. The viewfinder and mirror appear clean on visual inspection. Sold strictly as-is for parts or repair; please review all photos and ask questions before buying.

DETAILS
• Brand: Nikon
• Model: FG-20
• Type: 35mm film SLR camera
• Included: Camera body only — no lens
• Mount: Nikon F
• Condition: For parts or not working

SHIPPING
Packed with the body capped and generously cushioned in a sturdy box with tracking. ${STRUCTURED_RETURNS}

Please message with questions before purchase.`,
        conditionDescription:
          "Untested and sold as-is for parts or repair. No lens included; no battery was available to verify shutter, meter, or film advance. Viewfinder and mirror look clean.",
        itemSpecifics: [
          { name: "Brand", value: "Nikon" },
          { name: "Model", value: "FG-20" },
          { name: "Type", value: "35mm film camera" },
          { name: "Lens Included", value: "No" },
          { name: "Condition", value: "For parts or not working" },
          { name: "Mount", value: "Nikon F" },
        ],
        keywords: [
          "nikon fg-20",
          "film camera body",
          "for parts",
          "35mm slr",
          "nikon f mount",
        ],
        summary:
          "Makes the untested, body-only, as-is status unmistakable, adds Nikon F specifics, and aligns price with the parts-only condition formula using demo comps.",
      },
    },
    {
      detail: baseListing(now, {
        id: "204800000201",
        title: "Sony WH-1000XM4 Wireless Noise-Canceling Headphones",
        priceCents: 16399,
        imageUrl: "/samples/headphones.jpg",
        imageUrls: ["/samples/headphones.jpg"],
        listingUrl: null,
        format: "fixed_price",
        startTime: iso(now, -2),
        endTime: iso(now, 28),
        timeLeft: "P28D",
        sku: "FK-222222",
        origin: "flipkit",
        management: "inventory_api",
        categoryId: "112529",
        categoryName: "Headphones",
        categoryPath: "Consumer Electronics > Portable Audio & Headphones > Headphones",
        description:
          "Over-ear wireless noise-canceling headphones with a comfortable fit, long battery life, and balanced sound. Fully functional in demo checks. Ear cups and headband show light signs of use. Includes headphones and travel case.",
        condition: "Pre-owned",
        conditionId: 3000,
        conditionDescription: "Good condition — light wear on ear cups and headband.",
        itemSpecifics: [
          { name: "Brand", value: "Sony" },
          { name: "Model", value: "WH-1000XM4" },
          { name: "Type", value: "Over-ear headphones" },
          { name: "Color", value: "Black" },
        ],
        hasVariations: false,
        watchCount: 14,
      }),
      suggestion: {
        title: "Sony WH-1000XM4 Wireless Noise-Canceling Headphones — Black, Case",
        description: `Sony WH-1000XM4 over-ear wireless headphones with industry-leading noise cancellation, a comfortable fit, and long battery life. A strong pick for travel, commuting, or focused work.

CONDITION
Good pre-owned condition and fully functional. Ear cup cushions and headband show light signs of use; noise cancellation, Bluetooth pairing, and charging have been checked. Includes the headphones and protective travel case.

DETAILS
• Brand: Sony
• Model: WH-1000XM4
• Type: Over-ear headphones
• Color: Black
• Connectivity: Bluetooth / 3.5 mm
• Features: Active noise cancellation

SHIPPING
Ships in the protective case inside a sturdy box, typically within 2 business days. ${STRUCTURED_RETURNS}

Please message with questions before purchase.`,
        conditionDescription:
          "Good pre-owned condition. Fully functional with light wear on the ear cup cushions and headband. Includes travel case.",
        itemSpecifics: [
          { name: "Brand", value: "Sony" },
          { name: "Model", value: "WH-1000XM4" },
          { name: "Type", value: "Over-ear headphones" },
          { name: "Color", value: "Black" },
          { name: "Connectivity", value: "Bluetooth, 3.5 mm" },
          { name: "Features", value: "Active noise cancellation" },
        ],
        keywords: [
          "sony wh-1000xm4",
          "noise canceling headphones",
          "wireless headphones",
        ],
        summary:
          "Keeps the core title but adds color and case, fills in connectivity and noise-cancellation specifics, and expands the description into buyer-friendly sections.",
      },
    },
  ];
}

export function applyDemoListingPatch(
  listing: EbayListingDetail,
  patch: EbayListingPatch,
): EbayListingDetail {
  const nextTitle = patch.title?.trim() ?? listing.title;
  if (!nextTitle || nextTitle.length > 80) {
    throw new Error("eBay titles must be between 1 and 80 characters.");
  }
  if (patch.priceCents !== undefined) {
    if (!Number.isInteger(patch.priceCents) || patch.priceCents <= 0) {
      throw new Error("Enter a valid price greater than $0.");
    }
    if (listing.format !== "fixed_price") {
      throw new Error("Price edits are only supported for fixed-price listings.");
    }
  }
  const next: EbayListingDetail = {
    ...listing,
    title: nextTitle,
    description: patch.description?.trim() ?? listing.description,
    priceCents: patch.priceCents ?? listing.priceCents,
    conditionDescription:
      patch.conditionDescription !== undefined
        ? patch.conditionDescription.trim()
        : listing.conditionDescription,
    itemSpecifics: patch.itemSpecifics
      ? patch.itemSpecifics
          .map((entry) => ({ name: entry.name.trim(), value: entry.value.trim() }))
          .filter((entry) => entry.name && entry.value)
          .slice(0, 30)
      : listing.itemSpecifics,
  };
  return next;
}
