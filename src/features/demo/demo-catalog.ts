import type { ConditionGrade } from "@/features/condition/types";
import type { MarketComp } from "@/features/research/types";
import type { PackageType } from "@/features/shipping/types";
import { titleCase } from "@/lib/format";

export type DemoCompSeed = {
  title: string;
  priceCents: number;
  condition: string;
  daysAgo: number;
};

export type DemoProfileCondition = {
  grade: ConditionGrade;
  score: number;
  summary: string;
  defects: string[];
  positives: string[];
  recommendations: string[];
};

export type DemoProfileShipping = {
  type: PackageType;
  label: string;
  lengthIn: number;
  widthIn: number;
  heightIn: number;
  weightOz: number;
  fragile: boolean;
  packagingNotes: string[];
};

export type DemoProfile = {
  id: string;
  pattern: RegExp | null;
  title: string;
  brand: string;
  model: string;
  category: string;
  confidence: number;
  basePriceCents: number;
  description: string;
  attributes: Record<string, string>;
  keywords: string[];
  condition: DemoProfileCondition;
  comps: DemoCompSeed[];
  averageDaysToSell: number;
  sellThroughRate: number;
  photoNotes: string[];
  shipping: DemoProfileShipping;
};

const CAMERA_DESCRIPTION = `Classic 35mm film camera paired with a fast 50mm prime lens — a dependable setup for anyone getting into film photography.

The camera body shows light cosmetic wear consistent with careful use, while the lens glass is clean and clear. The aperture ring and focus ring move smoothly. Please review all photos for the exact cosmetic condition and included accessories.`;

const HEADPHONES_DESCRIPTION = `Over-ear wireless noise-canceling headphones with a comfortable fit, long battery life, and crisp, balanced sound.

Fully functional and paired successfully in demo checks. Ear cups and headband show light signs of use. Includes the headphones and a protective travel case; charging cable not pictured.`;

const LAMP_DESCRIPTION = `Sculptural mid-century style table lamp with a rounded ceramic base and a warm linen drum shade. A handsome accent for a living room, study, or bedside table.

The glaze has a subtle hand-finished variation that catches the light. The lamp powers on and the shade is intact with only faint age toning.`;

const JACKET_DESCRIPTION = `Broken-in vintage denim chore jacket with a relaxed fit, sturdy cotton twill, and classic patch pockets. Easy to layer and gets better with age.

Measurements and exact tag size should be confirmed before listing. No major stains or tears; soft fading throughout adds to the vintage character.`;

const SNEAKERS_DESCRIPTION = `Everyday retro running sneakers in a versatile white and grey colorway. Cushioned midsole and durable rubber outsole with plenty of life left.

Light creasing at the toe box and minor outsole wear. Cleaned and ready to wear. Please check the size tag and photos for details.`;

const LEGO_DESCRIPTION = `Large brick-built collector set with the original box and instructions. A rewarding build and an attractive display piece for fans of detailed architecture and interiors.

Set has been inventoried by color in demo data. Box shows shelf wear. Review the parts count and minifigure list before purchase.`;

const BOOK_DESCRIPTION = `Collectible hardcover edition with the original dust jacket. A great addition for readers and collectors alike.

Binding is tight and pages are clean. Dust jacket shows light shelf wear along the edges. Please review photos for the exact edition, printing, and condition notes.`;

const GAME_DESCRIPTION = `Classic home console bundle including one controller and a popular packed-in game. Tested and working in demo checks.

Console and controller show normal cosmetic wear from use. Cables and included titles are listed in the item specifics.`;

const WATCH_DESCRIPTION = `Automatic dive-style wristwatch with a stainless steel case, unidirectional bezel, and luminous hands. A timeless everyday piece.

The watch runs and keeps time in demo checks. Crystal is clear; bracelet shows light desk-diving marks. Service history is unknown.`;

const VASE_DESCRIPTION = `Hand-thrown studio pottery vase with a speckled matte glaze and an organic silhouette. Beautiful as a standalone sculpture or styled with dried branches.

No chips or cracks noted. Natural variation in the glaze and form is part of the handmade character.`;

const GENERAL_DESCRIPTION = `Pre-owned resale item in used condition. Please review all photos closely for details on finish, included pieces, and any cosmetic wear.

Sold as shown. Message with questions before purchase — additional photos are available on request.`;

const profiles: DemoProfile[] = [
  {
    id: "camera",
    pattern:
      /\b(camera|cameras|nikon|canon|fujifilm|fujifilm|pentax|olympus|leica|dslr|mirrorless|lens|35mm|film cam|fg-20|ae-1|polaroid|kodak)\b/i,
    title: "Nikon FG-20 35mm Film Camera with 50mm f/1.8 Lens",
    brand: "Nikon",
    model: "FG-20",
    category: "Cameras & Photo > Film Cameras",
    confidence: 0.93,
    basePriceCents: 18900,
    description: CAMERA_DESCRIPTION,
    attributes: {
      Brand: "Nikon",
      Model: "FG-20",
      Type: "35mm film camera",
      Lens: "50mm f/1.8",
      Color: "Black & silver",
      "Film format": "35mm",
    },
    keywords: [
      "nikon fg-20",
      "35mm film camera",
      "slr camera",
      "50mm lens",
      "vintage camera",
    ],
    condition: {
      grade: "good",
      score: 7,
      summary:
        "Clean, fully functional body with light cosmetic wear around the base plate and bright viewfinder.",
      defects: ["Light scuffing on base plate", "Minor dust around viewfinder"],
      positives: [
        "Clean lens glass with no visible haze",
        "Shutter and film advance operate smoothly",
      ],
      recommendations: [
        "Wipe down body with a microfiber cloth",
        "Photograph the lens glass at an angle",
      ],
    },
    comps: [
      {
        title: "Nikon FG-20 35mm SLR Film Camera Body Only",
        priceCents: 14500,
        condition: "Good",
        daysAgo: 41,
      },
      {
        title: "Nikon FG-20 Film Camera with 50mm f/1.8 Series E",
        priceCents: 16800,
        condition: "Good",
        daysAgo: 33,
      },
      {
        title: "Nikon FG-20 35mm Camera + 50mm Prime Lens — Tested",
        priceCents: 18250,
        condition: "Very Good",
        daysAgo: 26,
      },
      {
        title: "Nikon FG-20 SLR Film Camera w/ 50mm f/1.8 Lens",
        priceCents: 18900,
        condition: "Good",
        daysAgo: 19,
      },
      {
        title: "Nikon FG-20 35mm Film Camera Outfit — Clean Glass",
        priceCents: 20500,
        condition: "Like New",
        daysAgo: 13,
      },
      {
        title: "Nikon FG-20 + 50mm f/1.8 Lens, Strap & Case",
        priceCents: 22900,
        condition: "Excellent",
        daysAgo: 8,
      },
    ],
    averageDaysToSell: 16,
    sellThroughRate: 0.78,
    photoNotes: [
      "Camera body and lens are centered and easy to identify",
      "Demo photos are stylized illustrations",
    ],
    shipping: {
      type: "box",
      label: "Small sturdy box",
      lengthIn: 8,
      widthIn: 7,
      heightIn: 6,
      weightOz: 34,
      fragile: true,
      packagingNotes: [
        "Wrap the camera body and lens separately in bubble wrap.",
        "Fill empty space so the camera cannot shift during transit.",
        "Add a fragile label and consider carrier insurance.",
      ],
    },
  },
  {
    id: "headphones",
    pattern:
      /\b(headphone|headphones|headset|airpods|earbuds|bose|wh-1000|audio|speaker)\b/i,
    title: "Sony WH-1000XM4 Wireless Noise-Canceling Headphones",
    brand: "Sony",
    model: "WH-1000XM4",
    category: "Consumer Electronics > Portable Audio & Headphones > Headphones",
    confidence: 0.95,
    basePriceCents: 17800,
    description: HEADPHONES_DESCRIPTION,
    attributes: {
      Brand: "Sony",
      Model: "WH-1000XM4",
      Type: "Over-ear headphones",
      Color: "Black",
      Connectivity: "Bluetooth, 3.5mm",
      Features: "Active noise cancellation",
    },
    keywords: [
      "sony wh-1000xm4",
      "noise canceling headphones",
      "wireless headphones",
      "bluetooth headset",
    ],
    condition: {
      grade: "good",
      score: 8,
      summary: "Fully functional with light cosmetic wear on the ear cups and headband.",
      defects: ["Light wear on ear cup cushions", "Small surface scuff on headband"],
      positives: [
        "Noise cancellation and Bluetooth work",
        "Battery holds a full demo charge",
      ],
      recommendations: [
        "Wipe ear cups with a soft dry cloth",
        "Include the case and cable in the hero photo",
      ],
    },
    comps: [
      {
        title: "Sony WH-1000XM4 Wireless Headphones — Black, Case Included",
        priceCents: 12800,
        condition: "Fair",
        daysAgo: 38,
      },
      {
        title: "Sony WH-1000XM4 Noise Canceling Headphones",
        priceCents: 14500,
        condition: "Good",
        daysAgo: 30,
      },
      {
        title: "Sony WH-1000XM4 Wireless Over-Ear Headphones w/ Case",
        priceCents: 15900,
        condition: "Good",
        daysAgo: 22,
      },
      {
        title: "Sony WH-1000XM4 Bluetooth Headphones — Tested",
        priceCents: 16900,
        condition: "Very Good",
        daysAgo: 17,
      },
      {
        title: "Sony WH-1000XM4 Headphones with Travel Case",
        priceCents: 18200,
        condition: "Very Good",
        daysAgo: 11,
      },
      {
        title: "Sony WH-1000XM4 Noise Canceling Headphones — Mint",
        priceCents: 19800,
        condition: "Like New",
        daysAgo: 6,
      },
    ],
    averageDaysToSell: 11,
    sellThroughRate: 0.86,
    photoNotes: [
      "Product silhouette matches over-ear headphones",
      "Demo photos are stylized illustrations",
    ],
    shipping: {
      type: "box",
      label: "Medium box",
      lengthIn: 9,
      widthIn: 8,
      heightIn: 4,
      weightOz: 22,
      fragile: false,
      packagingNotes: [
        "Ship in the protective case inside a box to prevent hinge pressure.",
        "Keep the box under 1 lb to stay in the lowest ground rate tier.",
      ],
    },
  },
  {
    id: "lamp",
    pattern: /\b(lamp|lamps|lighting|light|sconce|pendant|chandelier|lantern)\b/i,
    title: "Mid-Century Ceramic Table Lamp with Linen Shade",
    brand: "Unbranded",
    model: "Mid-century ceramic",
    category: "Home & Garden > Lamps, Lighting & Ceiling Fans > Lamps",
    confidence: 0.84,
    basePriceCents: 9600,
    description: LAMP_DESCRIPTION,
    attributes: {
      Brand: "Unbranded",
      Type: "Table lamp",
      Style: "Mid-century modern",
      Material: "Ceramic, linen",
      Color: "Cream / sand",
      Power: "Corded electric",
    },
    keywords: [
      "mid-century lamp",
      "ceramic table lamp",
      "linen shade",
      "vintage lighting",
      "home decor",
    ],
    condition: {
      grade: "good",
      score: 7,
      summary:
        "Powers on and presents well, with a small glaze chip on the back of the base.",
      defects: ["Small glaze chip on rear of base", "Faint age toning on shade"],
      positives: ["No cracks in ceramic body", "Socket and cord appear sound"],
      recommendations: [
        "Photograph the glaze chip next to a ruler",
        "Dust the shade with a lint roller",
      ],
    },
    comps: [
      {
        title: "Mid Century Modern Ceramic Table Lamp with Linen Shade",
        priceCents: 6500,
        condition: "Fair",
        daysAgo: 62,
      },
      {
        title: "Vintage Cream Ceramic Lamp — Mid-Century Style",
        priceCents: 7400,
        condition: "Good",
        daysAgo: 51,
      },
      {
        title: "Mid-Century Modern Pottery Table Lamp",
        priceCents: 8200,
        condition: "Good",
        daysAgo: 40,
      },
      {
        title: "Sculptural Ceramic Table Lamp with Linen Drum Shade",
        priceCents: 9500,
        condition: "Good",
        daysAgo: 29,
      },
      {
        title: "Mid Century Ceramic Lamp — Sand Glaze",
        priceCents: 11200,
        condition: "Very Good",
        daysAgo: 18,
      },
      {
        title: "Designer Mid-Century Ceramic Table Lamp, 24 in.",
        priceCents: 13900,
        condition: "Excellent",
        daysAgo: 9,
      },
    ],
    averageDaysToSell: 19,
    sellThroughRate: 0.64,
    photoNotes: [
      "Lamp shape and shade are clearly visible",
      "Demo photos are stylized illustrations",
    ],
    shipping: {
      type: "box",
      label: "Large double-walled box",
      lengthIn: 18,
      widthIn: 14,
      heightIn: 12,
      weightOz: 88,
      fragile: true,
      packagingNotes: [
        "Detach the shade if possible and pack shade and base separately.",
        "Use a double-walled box with 3 in. of cushioning on every side.",
        "Ship the base upright and mark the box fragile.",
      ],
    },
  },
  {
    id: "jacket",
    pattern:
      /\b(jacket|coat|denim|shirt|hoodie|sweater|dress|jeans|carhartt|patagonia|chore coat)\b/i,
    title: "Vintage Denim Chore Jacket — Indigo, Size M",
    brand: "Unbranded",
    model: "Chore jacket",
    category: "Clothing, Shoes & Accessories > Men's Clothing > Coats, Jackets & Vests",
    confidence: 0.81,
    basePriceCents: 6400,
    description: JACKET_DESCRIPTION,
    attributes: {
      Brand: "Unbranded",
      Type: "Chore jacket",
      Size: "M (confirm from tag)",
      Color: "Indigo blue",
      Material: "100% cotton denim",
      Style: "Utility / workwear",
    },
    keywords: [
      "vintage chore jacket",
      "denim jacket",
      "indigo workwear",
      "utility jacket",
    ],
    condition: {
      grade: "good",
      score: 7,
      summary: "Gently worn with honest fading and no major flaws.",
      defects: ["Soft fading at cuffs and collar", "Loose thread at left pocket corner"],
      positives: ["All buttons present and secure", "No stains, rips, or odors"],
      recommendations: [
        "Include flat-lay measurements in the listing",
        "Photograph the size and care tags",
      ],
    },
    comps: [
      {
        title: "Vintage Denim Chore Jacket — Faded Indigo, Size M",
        priceCents: 4200,
        condition: "Fair",
        daysAgo: 45,
      },
      {
        title: "Indigo Cotton Work Jacket Vintage Style",
        priceCents: 5000,
        condition: "Good",
        daysAgo: 38,
      },
      {
        title: "Vintage Blue Denim Chore Coat — Medium",
        priceCents: 5600,
        condition: "Good",
        daysAgo: 27,
      },
      {
        title: "Classic Indigo Chore Jacket, Utility Pockets",
        priceCents: 6200,
        condition: "Very Good",
        daysAgo: 21,
      },
      {
        title: "Vintage Workwear Denim Jacket — Medium",
        priceCents: 7400,
        condition: "Very Good",
        daysAgo: 12,
      },
      {
        title: "Deadstock-Style Denim Chore Coat — Indigo",
        priceCents: 8900,
        condition: "Like New",
        daysAgo: 5,
      },
    ],
    averageDaysToSell: 17,
    sellThroughRate: 0.71,
    photoNotes: [
      "Garment is laid flat and fully visible",
      "Demo photos are stylized illustrations",
    ],
    shipping: {
      type: "poly_mailer",
      label: "Large poly mailer",
      lengthIn: 13,
      widthIn: 10,
      heightIn: 2,
      weightOz: 24,
      fragile: false,
      packagingNotes: [
        "Fold neatly and wrap in tissue before bagging.",
        "Use a poly mailer to keep the parcel light and water-resistant.",
      ],
    },
  },
  {
    id: "sneakers",
    pattern:
      /\b(sneaker|sneakers|shoes|boots|nike|adidas|jordan|new balance|vans|converse)\b/i,
    title: "Nike Air Max 90 Sneakers — White/Grey, Size 10",
    brand: "Nike",
    model: "Air Max 90",
    category: "Clothing, Shoes & Accessories > Men's Shoes > Athletic Shoes",
    confidence: 0.88,
    basePriceCents: 7400,
    description: SNEAKERS_DESCRIPTION,
    attributes: {
      Brand: "Nike",
      Model: "Air Max 90",
      Type: "Athletic sneakers",
      "US shoe size": "10",
      Color: "White / grey",
      Style: "Running-inspired",
    },
    keywords: [
      "nike air max 90",
      "white grey sneakers",
      "mens size 10",
      "retro running shoes",
    ],
    condition: {
      grade: "good",
      score: 7,
      summary: "Clean uppers with light creasing and minor outsole wear.",
      defects: ["Light toe-box creasing", "Minor outsole wear"],
      positives: ["No midsole crumbling", "Insoles and laces in good shape"],
      recommendations: [
        "Stuff shoes with paper before photographing",
        "Show outsole tread and size tag",
      ],
    },
    comps: [
      {
        title: "Nike Air Max 90 White Grey Mens Size 10",
        priceCents: 5200,
        condition: "Fair",
        daysAgo: 31,
      },
      {
        title: "Nike Air Max 90 Essential White/Grey",
        priceCents: 6000,
        condition: "Good",
        daysAgo: 24,
      },
      {
        title: "Nike Air Max 90 Sneakers — Size 10, Clean",
        priceCents: 6800,
        condition: "Good",
        daysAgo: 18,
      },
      {
        title: "Nike Air Max 90 White Grey Running Shoes",
        priceCents: 7400,
        condition: "Very Good",
        daysAgo: 13,
      },
      {
        title: "Nike Air Max 90 Retro White/Grey US 10",
        priceCents: 8300,
        condition: "Very Good",
        daysAgo: 8,
      },
      {
        title: "Nike Air Max 90 — White/Grey, Size 10, VNDS",
        priceCents: 9600,
        condition: "Like New",
        daysAgo: 4,
      },
    ],
    averageDaysToSell: 9,
    sellThroughRate: 0.9,
    photoNotes: ["Pair is styled in profile", "Demo photos are stylized illustrations"],
    shipping: {
      type: "box",
      label: "Shoe box",
      lengthIn: 14,
      widthIn: 10,
      heightIn: 5,
      weightOz: 38,
      fragile: false,
      packagingNotes: [
        "Place the shoebox inside a plain outer box.",
        "Keep the pair together with tissue to prevent scuffing.",
      ],
    },
  },
  {
    id: "toys",
    pattern:
      /\b(lego|toy|toys|action figure|figurine|board game|puzzle|doll|model kit)\b/i,
    title: "LEGO Creator Expert Modular Building Set — Complete with Box",
    brand: "LEGO",
    model: "Creator Expert",
    category: "Toys & Hobbies > Building Toys > LEGO",
    confidence: 0.87,
    basePriceCents: 16500,
    description: LEGO_DESCRIPTION,
    attributes: {
      Brand: "LEGO",
      Theme: "Creator Expert",
      Type: "Complete set",
      "Box included": "Yes",
      Instructions: "Included",
      "Age level": "16+",
    },
    keywords: [
      "lego creator expert",
      "modular building",
      "complete lego set",
      "lego with box",
    ],
    condition: {
      grade: "good",
      score: 7,
      summary: "Complete, gently displayed set with shelf wear on the outer box.",
      defects: ["Shelf wear on box corners", "Light dust on a few bricks"],
      positives: ["All minifigures included", "Instructions present and intact"],
      recommendations: [
        "Count and list each minifigure",
        "Show the box corners in a dedicated photo",
      ],
    },
    comps: [
      {
        title: "LEGO Creator Expert Modular Building — Complete, No Box",
        priceCents: 12100,
        condition: "Good",
        daysAgo: 29,
      },
      {
        title: "LEGO Creator Expert Set with Instructions",
        priceCents: 13900,
        condition: "Good",
        daysAgo: 23,
      },
      {
        title: "LEGO Modular Building Complete w/ Box",
        priceCents: 15400,
        condition: "Good",
        daysAgo: 18,
      },
      {
        title: "LEGO Creator Expert Modular — Complete, Box & Manual",
        priceCents: 16800,
        condition: "Very Good",
        daysAgo: 12,
      },
      {
        title: "LEGO Creator Expert Building Set — Adult Owned",
        priceCents: 18500,
        condition: "Very Good",
        daysAgo: 7,
      },
      {
        title: "LEGO Creator Expert Modular — Sealed Box",
        priceCents: 21900,
        condition: "New",
        daysAgo: 3,
      },
    ],
    averageDaysToSell: 12,
    sellThroughRate: 0.82,
    photoNotes: [
      "Boxed set is shown assembled",
      "Demo photos are stylized illustrations",
    ],
    shipping: {
      type: "box",
      label: "Large shipping box",
      lengthIn: 20,
      widthIn: 16,
      heightIn: 6,
      weightOz: 96,
      fragile: false,
      packagingNotes: [
        "Double-box the retail box to protect corners and value.",
        "Keep the parcel under 20 in. on its longest side if possible.",
      ],
    },
  },
  {
    id: "book",
    pattern: /\b(book|books|novel|hardcover|paperback|first edition|comic|manga)\b/i,
    title: "First Edition Hardcover Novel with Dust Jacket",
    brand: "Publisher",
    model: "First edition",
    category: "Books & Magazines > Books",
    confidence: 0.79,
    basePriceCents: 2800,
    description: BOOK_DESCRIPTION,
    attributes: {
      Format: "Hardcover",
      Edition: "First edition",
      "Dust jacket": "Yes",
      Language: "English",
      Genre: "Fiction",
    },
    keywords: [
      "first edition hardcover",
      "collectible book",
      "hardcover novel",
      "dust jacket",
    ],
    condition: {
      grade: "good",
      score: 7,
      summary: "Tight binding, clean pages, and a dust jacket with light edge wear.",
      defects: [
        "Light rubbing along dust jacket edges",
        "Small previous-owner mark inside cover",
      ],
      positives: ["No highlighting or marginalia in text", "Spine is square and tight"],
      recommendations: [
        "Photograph the copyright page to verify the printing",
        "Ship in a rigid mailer or bubble wrap",
      ],
    },
    comps: [
      {
        title: "Hardcover Novel with Dust Jacket — Good Reading Copy",
        priceCents: 1500,
        condition: "Fair",
        daysAgo: 55,
      },
      {
        title: "First Edition Fiction Hardcover",
        priceCents: 1900,
        condition: "Good",
        daysAgo: 47,
      },
      {
        title: "Collectible First Edition Novel — Hardcover",
        priceCents: 2400,
        condition: "Good",
        daysAgo: 39,
      },
      {
        title: "First Edition Hardcover w/ Dust Jacket",
        priceCents: 2900,
        condition: "Very Good",
        daysAgo: 28,
      },
      {
        title: "Hardcover Novel First Printing — Clean Copy",
        priceCents: 3500,
        condition: "Very Good",
        daysAgo: 16,
      },
      {
        title: "First Edition Hardcover Novel — Fine in Jacket",
        priceCents: 4700,
        condition: "Like New",
        daysAgo: 8,
      },
    ],
    averageDaysToSell: 24,
    sellThroughRate: 0.52,
    photoNotes: [
      "Book cover and edges are clearly visible",
      "Demo photos are stylized illustrations",
    ],
    shipping: {
      type: "padded_envelope",
      label: "Padded book mailer",
      lengthIn: 9,
      widthIn: 6,
      heightIn: 1.5,
      weightOz: 14,
      fragile: false,
      packagingNotes: [
        "Wrap the book in plastic first to protect from moisture.",
        "Use a rigid mailer for collectible editions.",
      ],
    },
  },
  {
    id: "game",
    pattern:
      /\b(video game|game|console|playstation|xbox|nintendo|switch|sega|atari|cartridge|controller)\b/i,
    title: "Retro Home Console Bundle with Controller and Game",
    brand: "Retro",
    model: "Home console",
    category: "Video Games & Consoles > Video Games",
    confidence: 0.86,
    basePriceCents: 8700,
    description: GAME_DESCRIPTION,
    attributes: {
      Platform: "Home console",
      Type: "Console bundle",
      "Controller included": "Yes",
      "Game included": "Yes",
      Region: "NTSC-U (verify)",
    },
    keywords: [
      "retro game console",
      "console bundle",
      "video game bundle",
      "tested console",
    ],
    condition: {
      grade: "good",
      score: 7,
      summary:
        "Tested and working bundle with normal cosmetic wear on the console shell.",
      defects: [
        "Light scratches on console shell",
        "Controller cable shows slight kinks",
      ],
      positives: ["Console powers on and reads a game", "Controller buttons respond"],
      recommendations: [
        "Show the console running on a TV in one photo",
        "List all included cables and games",
      ],
    },
    comps: [
      {
        title: "Retro Game Console Only — For Parts",
        priceCents: 6200,
        condition: "For parts",
        daysAgo: 26,
      },
      {
        title: "Retro Home Console with Controller",
        priceCents: 7100,
        condition: "Good",
        daysAgo: 21,
      },
      {
        title: "Classic Console Bundle with One Game",
        priceCents: 8000,
        condition: "Good",
        daysAgo: 16,
      },
      {
        title: "Retro Console + Controller + Game — Tested",
        priceCents: 8900,
        condition: "Very Good",
        daysAgo: 11,
      },
      {
        title: "Retro Home Console Bundle, Cables Included",
        priceCents: 10400,
        condition: "Very Good",
        daysAgo: 6,
      },
      {
        title: "Retro Console Complete in Box Bundle",
        priceCents: 12500,
        condition: "Like New",
        daysAgo: 2,
      },
    ],
    averageDaysToSell: 10,
    sellThroughRate: 0.88,
    photoNotes: [
      "Console and controller are centered",
      "Demo photos are stylized illustrations",
    ],
    shipping: {
      type: "box",
      label: "Medium box",
      lengthIn: 14,
      widthIn: 12,
      heightIn: 5,
      weightOz: 58,
      fragile: false,
      packagingNotes: [
        "Wrap console and controller separately.",
        "Coil cables loosely and secure with a twist tie.",
      ],
    },
  },
  {
    id: "watch",
    pattern: /\b(watch|watches|timepiece|seiko|casio|omega|rolex|chronograph)\b/i,
    title: "Seiko Automatic Dive Watch — Stainless Steel",
    brand: "Seiko",
    model: "Automatic diver",
    category: "Jewelry & Watches > Watches, Parts & Accessories > Wristwatches",
    confidence: 0.89,
    basePriceCents: 21500,
    description: WATCH_DESCRIPTION,
    attributes: {
      Brand: "Seiko",
      Type: "Wristwatch",
      Movement: "Automatic",
      Case: "Stainless steel",
      "Case size": "42mm (verify)",
      "Water resistance": "200m (verify)",
    },
    keywords: ["seiko diver", "automatic watch", "stainless steel watch", "dive watch"],
    condition: {
      grade: "good",
      score: 8,
      summary: "Runs and keeps time; crystal is clear with light bracelet wear.",
      defects: [
        "Light desk-diving marks on bracelet",
        "Minor bezel alignment play (demo note)",
      ],
      positives: ["Crystal free of visible scratches", "Crown screws down properly"],
      recommendations: [
        "Set the time and date for the hero photo",
        "Photograph the caseback and clasp",
      ],
    },
    comps: [
      {
        title: "Seiko Automatic Dive Watch — Worn Condition",
        priceCents: 16000,
        condition: "Fair",
        daysAgo: 42,
      },
      {
        title: "Seiko Stainless Steel Diver Automatic Watch",
        priceCents: 18400,
        condition: "Good",
        daysAgo: 35,
      },
      {
        title: "Seiko Automatic Dive Watch on Bracelet",
        priceCents: 20800,
        condition: "Good",
        daysAgo: 25,
      },
      {
        title: "Seiko Diver Automatic — Stainless Steel, Clean",
        priceCents: 22400,
        condition: "Very Good",
        daysAgo: 17,
      },
      {
        title: "Seiko Automatic Dive Watch with Box",
        priceCents: 25100,
        condition: "Very Good",
        daysAgo: 10,
      },
      {
        title: "Seiko Diver Automatic — Like New Condition",
        priceCents: 28900,
        condition: "Like New",
        daysAgo: 4,
      },
    ],
    averageDaysToSell: 18,
    sellThroughRate: 0.69,
    photoNotes: [
      "Watch dial and bracelet are clearly visible",
      "Demo photos are stylized illustrations",
    ],
    shipping: {
      type: "box",
      label: "Small padded box",
      lengthIn: 6,
      widthIn: 5,
      heightIn: 4,
      weightOz: 12,
      fragile: false,
      packagingNotes: [
        "Ship in a watch box or well-padded small box.",
        "Consider signature confirmation for orders over $200.",
      ],
    },
  },
  {
    id: "decor",
    pattern:
      /\b(vase|pottery|ceramic|home decor|painting|art print|sculpture|bowl|dish|glassware|decor)\b/i,
    title: "Handmade Studio Pottery Vase — Speckled Glaze",
    brand: "Studio pottery",
    model: "Hand-thrown vase",
    category: "Home & Garden > Home Décor > Vases",
    confidence: 0.83,
    basePriceCents: 5800,
    description: VASE_DESCRIPTION,
    attributes: {
      Type: "Vase",
      Material: "Stoneware ceramic",
      Finish: "Speckled matte glaze",
      Color: "Cream / brown",
      Style: "Studio pottery",
      Handmade: "Yes",
    },
    keywords: [
      "studio pottery vase",
      "handmade ceramic vase",
      "speckled glaze",
      "home decor",
    ],
    condition: {
      grade: "good",
      score: 8,
      summary: "Excellent display condition with no chips, cracks, or repairs noted.",
      defects: [],
      positives: ["Glaze is even and intact", "Stable base with felt pads"],
      recommendations: [
        "Style with dried stems for the cover photo",
        "Show scale next to a common household object",
      ],
    },
    comps: [
      {
        title: "Studio Pottery Vase — Speckled Glaze",
        priceCents: 3400,
        condition: "Good",
        daysAgo: 48,
      },
      {
        title: "Handmade Ceramic Vase, Neutral Home Decor",
        priceCents: 4200,
        condition: "Good",
        daysAgo: 37,
      },
      {
        title: "Hand-Thrown Stoneware Vase — Matte Glaze",
        priceCents: 5100,
        condition: "Very Good",
        daysAgo: 29,
      },
      {
        title: "Artisan Studio Pottery Vase — Speckled Cream",
        priceCents: 5900,
        condition: "Very Good",
        daysAgo: 20,
      },
      {
        title: "Handmade Pottery Vase — Signed Studio Piece",
        priceCents: 6800,
        condition: "Very Good",
        daysAgo: 12,
      },
      {
        title: "Studio Pottery Sculptural Vase — Mint",
        priceCents: 8200,
        condition: "Like New",
        daysAgo: 5,
      },
    ],
    averageDaysToSell: 21,
    sellThroughRate: 0.58,
    photoNotes: [
      "Vase form and glaze are visible",
      "Demo photos are stylized illustrations",
    ],
    shipping: {
      type: "box",
      label: "Medium box with cushioning",
      lengthIn: 10,
      widthIn: 8,
      heightIn: 8,
      weightOz: 36,
      fragile: true,
      packagingNotes: [
        "Wrap the vase in bubble wrap and fill the interior with paper.",
        "Use a box at least 2 in. larger on every side.",
        "Mark fragile and add insurance.",
      ],
    },
  },
];

export const generalDemoProfile: DemoProfile = {
  id: "general",
  pattern: null,
  title: "Unidentified Resale Item",
  brand: "Unbranded",
  model: "Unknown",
  category: "Everything Else > Resale Items",
  confidence: 0.56,
  basePriceCents: 4200,
  description: GENERAL_DESCRIPTION,
  attributes: {
    Type: "Assorted resale item",
    Brand: "Unbranded",
    Condition: "Pre-owned",
  },
  keywords: ["resale item", "pre-owned", "secondhand find"],
  condition: {
    grade: "good",
    score: 7,
    summary:
      "Pre-owned condition with light signs of use. Review every photo for details.",
    defects: ["Signs of normal use — confirm from photos"],
    positives: ["Item appears complete as pictured"],
    recommendations: [
      "Add a close-up of any flaws",
      "Confirm measurements and included pieces",
    ],
  },
  comps: [
    {
      title: "Assorted Resale Lot — Home Goods",
      priceCents: 2600,
      condition: "Fair",
      daysAgo: 36,
    },
    {
      title: "Pre-Owned Household Item — Good Condition",
      priceCents: 3200,
      condition: "Good",
      daysAgo: 29,
    },
    {
      title: "Secondhand Home Item, As Pictured",
      priceCents: 3900,
      condition: "Good",
      daysAgo: 22,
    },
    {
      title: "Pre-Owned Resale Item — Clean & Tested",
      priceCents: 4400,
      condition: "Very Good",
      daysAgo: 15,
    },
    {
      title: "Like-New Household Item with Accessories",
      priceCents: 5200,
      condition: "Very Good",
      daysAgo: 9,
    },
    {
      title: "Premium Resale Find — Excellent Condition",
      priceCents: 6500,
      condition: "Like New",
      daysAgo: 4,
    },
  ],
  averageDaysToSell: 20,
  sellThroughRate: 0.5,
  photoNotes: [
    "No demo category matched your note — generic demo profile applied",
    "Demo photos are stylized illustrations",
  ],
  shipping: {
    type: "box",
    label: "Medium all-purpose box",
    lengthIn: 12,
    widthIn: 10,
    heightIn: 6,
    weightOz: 32,
    fragile: false,
    packagingNotes: [
      "Choose a box with at least 2 in. of padding on every side.",
      "Weigh the packed parcel before buying postage.",
    ],
  },
};

// Order matters for ties: more specific profiles are listed before broad ones
// (e.g. "lamp" appears before "decor" so a ceramic table lamp matches the lamp profile).
const orderedProfiles = profiles;

function scoreProfile(profile: DemoProfile, hint: string): number {
  if (!profile.pattern) return 0;
  const matches = hint.match(new RegExp(profile.pattern.source, "gi"));
  return matches?.length ?? 0;
}

/**
 * Deterministically picks a demo profile from a short note or title.
 * It never inspects pixels — demo output is always labelled as such in the UI.
 */
export function detectDemoProfile(hint: string): DemoProfile {
  const normalized = hint.trim();
  if (!normalized) return generalDemoProfile;

  let best: { profile: DemoProfile; score: number } | null = null;
  for (const profile of orderedProfiles) {
    const score = scoreProfile(profile, normalized);
    if (score > 0 && (!best || score > best.score)) {
      best = { profile, score };
    }
  }
  if (best) return best.profile;

  const title = titleCase(normalized.replace(/\s+/g, " ")).slice(0, 70);
  return {
    ...generalDemoProfile,
    title,
    attributes: {
      ...generalDemoProfile.attributes,
      Type: title,
    },
    keywords: [normalized.toLowerCase(), ...generalDemoProfile.keywords],
  };
}

export function buildDemoComps(
  profile: DemoProfile,
  now: Date,
  basePriceCents = profile.basePriceCents,
): MarketComp[] {
  const scale = profile.basePriceCents > 0 ? basePriceCents / profile.basePriceCents : 1;
  return profile.comps.map((seed, index) => {
    const date = new Date(now.getTime() - seed.daysAgo * 24 * 60 * 60 * 1000);
    return {
      id: `demo-${profile.id}-${index + 1}`,
      title: seed.title,
      priceCents: Math.max(100, Math.round((seed.priceCents * scale) / 50) * 50),
      currency: "USD",
      condition: seed.condition,
      kind: "sold",
      date: date.toISOString(),
      platform: "eBay",
      url: null,
      matchScore: Math.max(0.6, 0.96 - index * 0.035),
    } satisfies MarketComp;
  });
}
