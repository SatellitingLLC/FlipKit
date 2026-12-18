import { mkdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const outDir = path.join(process.cwd(), "public", "samples");
await mkdir(outDir, { recursive: true });

const grain = `
  <filter id="grain">
    <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch" result="noise"/>
    <feColorMatrix in="noise" type="saturate" values="0" result="mono"/>
    <feComponentTransfer in="mono" result="soft">
      <feFuncA type="linear" slope="0.11"/>
    </feComponentTransfer>
    <feBlend in="SourceGraphic" in2="soft" mode="multiply"/>
  </filter>
`;

const cameraSvg = `
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200" viewBox="0 0 1200 1200">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f3e7d7"/>
      <stop offset="0.55" stop-color="#e4cfb5"/>
      <stop offset="1" stop-color="#c7a686"/>
    </linearGradient>
    <radialGradient id="sun" cx="0.22" cy="0.16" r="0.8">
      <stop offset="0" stop-color="#fffaf0" stop-opacity="0.95"/>
      <stop offset="1" stop-color="#fffaf0" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="silver" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f4f1ea"/>
      <stop offset="0.45" stop-color="#cfcdc5"/>
      <stop offset="1" stop-color="#95948c"/>
    </linearGradient>
    <linearGradient id="body" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#333531"/>
      <stop offset="0.55" stop-color="#20221f"/>
      <stop offset="1" stop-color="#121411"/>
    </linearGradient>
    <linearGradient id="grip" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#343632"/>
      <stop offset="0.55" stop-color="#1b1d1a"/>
      <stop offset="1" stop-color="#2a2c28"/>
    </linearGradient>
    <linearGradient id="metalRing" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f0eee8"/>
      <stop offset="0.3" stop-color="#9d9c95"/>
      <stop offset="0.6" stop-color="#e3e1da"/>
      <stop offset="1" stop-color="#6e6e68"/>
    </linearGradient>
    <radialGradient id="glass" cx="0.38" cy="0.34" r="0.76">
      <stop offset="0" stop-color="#7fa2bb"/>
      <stop offset="0.22" stop-color="#345671"/>
      <stop offset="0.55" stop-color="#152a3d"/>
      <stop offset="0.85" stop-color="#09131d"/>
      <stop offset="1" stop-color="#04080d"/>
    </radialGradient>
    <linearGradient id="floor" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#b08d6c" stop-opacity="0.55"/>
      <stop offset="1" stop-color="#8e6b4d" stop-opacity="0.25"/>
    </linearGradient>
    <filter id="shadow" x="-30%" y="-30%" width="160%" height="180%">
      <feDropShadow dx="0" dy="26" stdDeviation="24" flood-color="#3a2818" flood-opacity="0.38"/>
    </filter>
    <filter id="blur"><feGaussianBlur stdDeviation="22"/></filter>
    <filter id="softShadow" x="-20%" y="-40%" width="140%" height="200%">
      <feDropShadow dx="0" dy="8" stdDeviation="8" flood-color="#0f0f0e" flood-opacity="0.35"/>
    </filter>
    ${grain}
  </defs>
  <g filter="url(#grain)">
    <rect width="1200" height="1200" fill="url(#bg)"/>
    <circle cx="240" cy="190" r="560" fill="url(#sun)"/>
    <polygon points="0,985 1200,800 1200,1200 0,1200" fill="url(#floor)"/>
    <ellipse cx="630" cy="918" rx="430" ry="64" fill="#3a2818" opacity="0.34" filter="url(#blur)"/>

    <g transform="rotate(-3.5 600 610)" filter="url(#shadow)">
      <!-- strap lugs -->
      <rect x="176" y="372" width="52" height="58" rx="16" fill="#77766f"/>
      <rect x="974" y="372" width="52" height="58" rx="16" fill="#77766f"/>
      <circle cx="200" cy="400" r="11" fill="#c8a986"/>
      <circle cx="1002" cy="400" r="11" fill="#c8a986"/>

      <!-- prism hump -->
      <path d="M438 372 L490 268 Q503 242 532 242 H690 Q719 242 732 268 L784 372 Z" fill="url(#silver)"/>
      <path d="M510 270 Q518 258 538 258 H684 Q704 258 712 270 L738 326 H484 Z" fill="#242623"/>
      <rect x="522" y="278" width="188" height="24" rx="8" fill="#3d4548"/>
      <rect x="530" y="283" width="70" height="9" rx="4.5" fill="#8eafc0" opacity="0.7"/>

      <!-- top plate -->
      <rect x="228" y="346" width="744" height="132" rx="42" fill="url(#silver)"/>
      <rect x="252" y="354" width="696" height="22" rx="11" fill="#ffffff" opacity="0.32"/>

      <!-- dials -->
      <g filter="url(#softShadow)">
        <rect x="876" y="300" width="86" height="58" rx="18" fill="url(#metalRing)"/>
        <rect x="884" y="288" width="70" height="36" rx="12" fill="#c9c7bf"/>
        <rect x="780" y="318" width="66" height="42" rx="14" fill="url(#metalRing)"/>
        <circle cx="344" cy="340" r="36" fill="url(#metalRing)"/>
        <circle cx="344" cy="334" r="26" fill="#e9e7e0"/>
        <circle cx="344" cy="334" r="13" fill="#ff6b3d"/>
      </g>

      <!-- body -->
      <rect x="208" y="424" width="784" height="420" rx="58" fill="url(#body)"/>
      <rect x="230" y="470" width="740" height="350" rx="42" fill="#1b1d1a" opacity="0.7"/>
      <rect x="478" y="700" width="236" height="64" rx="16" fill="#0e100e" stroke="#3a3c37" stroke-width="2"/>
      <rect x="500" y="718" width="96" height="10" rx="5" fill="#ff6b3d"/>
      <rect x="500" y="738" width="150" height="7" rx="3.5" fill="#777972"/>
      <circle cx="672" cy="736" r="12" fill="#ff6b3d"/>

      <!-- grip -->
      <rect x="208" y="440" width="168" height="396" rx="56" fill="url(#grip)"/>
      <g opacity="0.38" stroke="#6c6f67" stroke-width="4" stroke-linecap="round">
        <path d="M252 486 H332"/>
        <path d="M246 526 H338"/>
        <path d="M242 566 H342"/>
        <path d="M242 606 H342"/>
        <path d="M246 646 H338"/>
        <path d="M252 686 H332"/>
        <path d="M262 726 H322"/>
      </g>

      <!-- lens -->
      <circle cx="650" cy="640" r="224" fill="#0b0c0b" opacity="0.55"/>
      <circle cx="650" cy="626" r="208" fill="url(#metalRing)"/>
      <circle cx="650" cy="626" r="188" fill="#1d1f1c"/>
      <g stroke="#4d4f49" stroke-width="5" opacity="0.8">
        ${Array.from({ length: 28 }, (_, i) => {
          const angle = (i / 28) * Math.PI * 2;
          const x1 = 650 + Math.cos(angle) * 174;
          const y1 = 626 + Math.sin(angle) * 174;
          const x2 = 650 + Math.cos(angle) * 194;
          const y2 = 626 + Math.sin(angle) * 194;
          return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
        }).join("")}
      </g>
      <circle cx="650" cy="626" r="154" fill="url(#metalRing)"/>
      <circle cx="650" cy="626" r="134" fill="#161816"/>
      <circle cx="650" cy="626" r="112" fill="#252823"/>
      <circle cx="650" cy="626" r="96" fill="url(#glass)"/>
      <!-- aperture blades -->
      <g opacity="0.42">
        <polygon points="650,560 712,596 712,660 650,696 588,660 588,596" fill="#0c1620" stroke="#5d7f98" stroke-width="3"/>
        <polygon points="650,576 700,606 700,650 650,680 600,650 600,606" fill="#122334"/>
      </g>
      <ellipse cx="618" cy="590" rx="42" ry="26" fill="#d9efff" opacity="0.5" transform="rotate(-28 618 590)"/>
      <circle cx="694" cy="662" r="13" fill="#9bc9e6" opacity="0.32"/>
      <circle cx="650" cy="626" r="96" fill="none" stroke="#0a0c0c" stroke-width="8"/>
      <circle cx="650" cy="626" r="134" fill="none" stroke="#ff6b3d" stroke-width="3" opacity="0.7"/>
    </g>
  </g>
</svg>
`;

const headphonesSvg = `
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200" viewBox="0 0 1200 1200">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1d4f40"/>
      <stop offset="0.55" stop-color="#174235"/>
      <stop offset="1" stop-color="#0d2b23"/>
    </linearGradient>
    <radialGradient id="spot" cx="0.5" cy="0.42" r="0.55">
      <stop offset="0" stop-color="#7bb19c" stop-opacity="0.5"/>
      <stop offset="1" stop-color="#7bb19c" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="cup" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#3a3f3c"/>
      <stop offset="0.45" stop-color="#1d211f"/>
      <stop offset="1" stop-color="#0f1211"/>
    </linearGradient>
    <linearGradient id="cushion" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f3e6d2"/>
      <stop offset="0.6" stop-color="#d9c2a1"/>
      <stop offset="1" stop-color="#b29671"/>
    </linearGradient>
    <linearGradient id="band" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f7f0e3"/>
      <stop offset="0.5" stop-color="#d9c9b1"/>
      <stop offset="1" stop-color="#b59f82"/>
    </linearGradient>
    <filter id="shadow" x="-30%" y="-30%" width="160%" height="180%">
      <feDropShadow dx="0" dy="26" stdDeviation="24" flood-color="#04130f" flood-opacity="0.55"/>
    </filter>
    <filter id="smallShadow" x="-30%" y="-30%" width="160%" height="180%">
      <feDropShadow dx="0" dy="10" stdDeviation="10" flood-color="#04130f" flood-opacity="0.45"/>
    </filter>
    <filter id="blur"><feGaussianBlur stdDeviation="26"/></filter>
    ${grain}
  </defs>
  <g filter="url(#grain)">
    <rect width="1200" height="1200" fill="url(#bg)"/>
    <circle cx="600" cy="520" r="520" fill="url(#spot)"/>
    <circle cx="600" cy="610" r="390" fill="none" stroke="#d9f27a" stroke-opacity="0.13" stroke-width="2"/>
    <circle cx="600" cy="610" r="470" fill="none" stroke="#fcfbf8" stroke-opacity="0.07" stroke-width="2"/>
    <ellipse cx="600" cy="1040" rx="390" ry="54" fill="#04130f" opacity="0.55" filter="url(#blur)"/>

    <!-- headband -->
    <g filter="url(#shadow)">
      <path d="M296 676 C296 218 904 218 904 676" fill="none" stroke="url(#band)" stroke-width="62" stroke-linecap="round"/>
      <path d="M322 650 C330 270 870 270 878 650" fill="none" stroke="#fffaf0" stroke-opacity="0.28" stroke-width="14" stroke-linecap="round"/>
      <path d="M374 610 C384 356 816 356 826 610" fill="none" stroke="#1b2220" stroke-width="34" stroke-linecap="round"/>
      <path d="M374 606 C384 352 816 352 826 606" fill="none" stroke="#39403c" stroke-width="8" stroke-linecap="round" opacity="0.8"/>
    </g>

    <!-- stems -->
    <rect x="258" y="596" width="76" height="150" rx="28" fill="#1a1e1c" filter="url(#smallShadow)"/>
    <rect x="866" y="596" width="76" height="150" rx="28" fill="#1a1e1c" filter="url(#smallShadow)"/>

    <!-- left ear cup -->
    <g filter="url(#shadow)">
      <ellipse cx="316" cy="760" rx="142" ry="205" fill="url(#cup)"/>
      <ellipse cx="294" cy="752" rx="94" ry="150" fill="none" stroke="#ff7a4d" stroke-width="14" opacity="0.95"/>
      <ellipse cx="316" cy="760" rx="112" ry="172" fill="#151817" opacity="0.6"/>
      <ellipse cx="306" cy="746" rx="70" ry="118" fill="#242927"/>
      <ellipse cx="282" cy="706" rx="24" ry="62" fill="#fff" opacity="0.11" transform="rotate(-12 282 706)"/>
      <ellipse cx="394" cy="762" rx="62" ry="162" fill="url(#cushion)"/>
      <ellipse cx="414" cy="762" rx="34" ry="124" fill="#3b2f22" opacity="0.5"/>
      <ellipse cx="386" cy="762" rx="20" ry="100" fill="#2a2118" opacity="0.35"/>
    </g>

    <!-- right ear cup -->
    <g filter="url(#shadow)">
      <ellipse cx="884" cy="760" rx="142" ry="205" fill="url(#cup)"/>
      <ellipse cx="906" cy="752" rx="94" ry="150" fill="none" stroke="#ff7a4d" stroke-width="14" opacity="0.95"/>
      <ellipse cx="884" cy="760" rx="112" ry="172" fill="#151817" opacity="0.6"/>
      <ellipse cx="894" cy="746" rx="70" ry="118" fill="#242927"/>
      <ellipse cx="918" cy="706" rx="24" ry="62" fill="#fff" opacity="0.11" transform="rotate(12 918 706)"/>
      <ellipse cx="806" cy="762" rx="62" ry="162" fill="url(#cushion)"/>
      <ellipse cx="786" cy="762" rx="34" ry="124" fill="#3b2f22" opacity="0.5"/>
      <ellipse cx="814" cy="762" rx="20" ry="100" fill="#2a2118" opacity="0.35"/>
    </g>

    <!-- subtle accent spark -->
    <circle cx="978" cy="288" r="10" fill="#d9f27a"/>
    <circle cx="1020" cy="330" r="4" fill="#d9f27a" opacity="0.65"/>
    <circle cx="192" cy="316" r="6" fill="#ff7a4d" opacity="0.85"/>
  </g>
</svg>
`;

const lampSvg = `
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200" viewBox="0 0 1200 1200">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f8eee0"/>
      <stop offset="0.55" stop-color="#f0dcc2"/>
      <stop offset="1" stop-color="#e2bf9b"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.42" r="0.5">
      <stop offset="0" stop-color="#fff4d6" stop-opacity="0.95"/>
      <stop offset="0.55" stop-color="#ffe8b8" stop-opacity="0.4"/>
      <stop offset="1" stop-color="#ffe8b8" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="shade" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#e7cfa9"/>
      <stop offset="0.28" stop-color="#fff6e3"/>
      <stop offset="0.58" stop-color="#f6e5c6"/>
      <stop offset="1" stop-color="#cfae82"/>
    </linearGradient>
    <linearGradient id="brass" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#7d5c2e"/>
      <stop offset="0.45" stop-color="#e2ba70"/>
      <stop offset="1" stop-color="#8b6734"/>
    </linearGradient>
    <linearGradient id="ceramic" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f2d9b9"/>
      <stop offset="0.42" stop-color="#d9a679"/>
      <stop offset="1" stop-color="#9e6a45"/>
    </linearGradient>
    <linearGradient id="table" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#9b6f4d"/>
      <stop offset="1" stop-color="#6f4a30"/>
    </linearGradient>
    <filter id="shadow" x="-30%" y="-30%" width="160%" height="180%">
      <feDropShadow dx="0" dy="22" stdDeviation="20" flood-color="#4b2e18" flood-opacity="0.35"/>
    </filter>
    <filter id="blur"><feGaussianBlur stdDeviation="28"/></filter>
    ${grain}
  </defs>
  <g filter="url(#grain)">
    <rect width="1200" height="1200" fill="url(#bg)"/>
    <!-- window light shaft -->
    <polygon points="0,0 470,0 850,940 240,940" fill="#fffdf6" opacity="0.32"/>
    <polygon points="560,0 760,0 1060,800 950,880" fill="#fffdf6" opacity="0.22"/>
    <circle cx="600" cy="500" r="520" fill="url(#glow)"/>

    <!-- table -->
    <rect x="0" y="928" width="1200" height="272" fill="url(#table)"/>
    <rect x="0" y="928" width="1200" height="18" fill="#c4936a" opacity="0.55"/>
    <!-- books on table -->
    <g opacity="0.92">
      <rect x="118" y="896" width="248" height="34" rx="8" fill="#214a3d"/>
      <rect x="142" y="866" width="210" height="32" rx="8" fill="#ff8a5f"/>
      <rect x="158" y="872" width="178" height="6" rx="3" fill="#ffd9c7" opacity="0.7"/>
      <rect x="144" y="900" width="204" height="8" rx="4" fill="#e8dcc9" opacity="0.55"/>
    </g>
    <!-- shadow -->
    <ellipse cx="602" cy="932" rx="280" ry="40" fill="#3f2817" opacity="0.42" filter="url(#blur)"/>

    <!-- lamp -->
    <g filter="url(#shadow)">
      <!-- base -->
      <path d="M500 930 C450 838 480 736 600 724 C720 736 750 838 700 930 Z" fill="url(#ceramic)"/>
      <ellipse cx="600" cy="930" rx="100" ry="16" fill="#7e5438" opacity="0.6"/>
      <path d="M520 820 C540 772 574 750 612 744" fill="none" stroke="#fff4e2" stroke-width="16" stroke-linecap="round" opacity="0.45"/>
      <!-- speckles -->
      <g fill="#f8ead4" opacity="0.55">
        <circle cx="560" cy="804" r="4"/><circle cx="604" cy="786" r="3"/><circle cx="646" cy="828" r="4"/>
        <circle cx="582" cy="864" r="3"/><circle cx="636" cy="884" r="3.5"/><circle cx="532" cy="870" r="3"/>
        <circle cx="664" cy="790" r="2.5"/><circle cx="600" cy="842" r="2.5"/><circle cx="670" cy="904" r="3"/>
      </g>
      <g fill="#6e452b" opacity="0.35">
        <circle cx="574" cy="838" r="3"/><circle cx="622" cy="812" r="3"/><circle cx="548" cy="894" r="3"/>
        <circle cx="652" cy="860" r="2.5"/><circle cx="606" cy="902" r="2.5"/>
      </g>
      <!-- neck -->
      <rect x="580" y="576" width="40" height="158" rx="14" fill="url(#brass)"/>
      <rect x="568" y="716" width="64" height="24" rx="12" fill="url(#brass)"/>
      <circle cx="600" cy="676" r="15" fill="#2b2620"/>
      <circle cx="596" cy="672" r="5" fill="#f5d99a" opacity="0.6"/>
      <!-- shade -->
      <path d="M376 270 L824 270 L932 566 L268 566 Z" fill="url(#shade)"/>
      <ellipse cx="600" cy="566" rx="332" ry="34" fill="#e2c59a"/>
      <ellipse cx="600" cy="566" rx="318" ry="26" fill="#fff2d6"/>
      <ellipse cx="600" cy="566" rx="292" ry="20" fill="#ffe6ad" opacity="0.75"/>
      <ellipse cx="600" cy="270" rx="224" ry="24" fill="#d8bd94"/>
      <ellipse cx="600" cy="266" rx="204" ry="16" fill="#f9ead0"/>
      <path d="M474 286 L380 550" stroke="#d3b489" stroke-width="4" opacity="0.45"/>
      <path d="M726 286 L820 550" stroke="#c8a577" stroke-width="4" opacity="0.4"/>
      <path d="M600 280 L600 552" stroke="#dcc19a" stroke-width="3" opacity="0.35"/>
      <rect x="376" y="270" width="448" height="20" rx="8" fill="#d0ae7f" opacity="0.55"/>
    </g>

    <!-- warm glow overlay on shade -->
    <ellipse cx="600" cy="430" rx="260" ry="190" fill="#fff2bd" opacity="0.18" filter="url(#blur)"/>
  </g>
</svg>
`;

const targets = [
  ["camera.jpg", cameraSvg],
  ["headphones.jpg", headphonesSvg],
  ["lamp.jpg", lampSvg],
];

for (const [fileName, svg] of targets) {
  const output = path.join(outDir, fileName);
  const info = await sharp(Buffer.from(svg))
    .resize(1200, 1200)
    .jpeg({ quality: 88, mozjpeg: true })
    .toFile(output);
  console.log(
    `Generated ${fileName}: ${info.width}x${info.height}, ${(info.size / 1024).toFixed(0)} KB`,
  );
}
