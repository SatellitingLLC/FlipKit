import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const css = fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8");

function token(name: string): string {
  const match = css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`));
  if (!match) throw new Error(`Missing color token: ${name}`);
  return match[1].toLowerCase();
}

function luminance(hex: string): number {
  const channels = hex
    .replace("#", "")
    .match(/../g)!
    .map((value) => parseInt(value, 16) / 255)
    .map((value) =>
      value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4),
    );
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

function blend(foreground: string, background: string, alpha: number): string {
  const fg = foreground
    .replace("#", "")
    .match(/../g)!
    .map((v) => parseInt(v, 16));
  const bg = background
    .replace("#", "")
    .match(/../g)!
    .map((v) => parseInt(v, 16));
  return `#${fg
    .map((value, index) =>
      Math.round(value * alpha + bg[index] * (1 - alpha))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

const textPairs: Array<[string, string]> = [
  ["ink", "canvas"],
  ["ink", "paper"],
  ["muted", "canvas"],
  ["muted", "paper"],
  ["muted", "sage"],
  ["muted", "tangerine-soft"],
  ["muted", "warning-soft"],
  ["muted", "danger-soft"],
  ["muted", "sky"],
  ["muted", "butter"],
  ["muted-soft", "canvas"],
  ["muted-soft", "paper"],
  ["muted-soft", "white"],
  ["tangerine-deep", "paper"],
  ["tangerine-deep", "canvas"],
  ["tangerine-deep", "tangerine-soft"],
  ["tangerine-deep", "sage"],
  ["success", "success-soft"],
  ["success", "paper"],
  ["warning", "warning-soft"],
  ["warning", "paper"],
  ["warning", "butter"],
  ["danger", "danger-soft"],
  ["danger", "paper"],
  ["info", "sky"],
  ["info", "paper"],
  ["paper", "forest"],
  ["paper", "forest-deep"],
  ["lime", "forest"],
  ["lime", "forest-deep"],
  ["ink", "tangerine"],
  ["ink", "tangerine-hover"],
  ["paper", "danger"],
];

describe("theme token contrast (WCAG AA)", () => {
  it.each(textPairs)("%s on %s is at least 4.5:1", (foreground, background) => {
    const tokens = {
      white: "#ffffff",
      ...Object.fromEntries(
        [
          "ink",
          "canvas",
          "paper",
          "forest",
          "forest-deep",
          "sage",
          "lime",
          "tangerine",
          "tangerine-hover",
          "tangerine-deep",
          "tangerine-soft",
          "butter",
          "sky",
          "muted",
          "muted-soft",
          "success",
          "success-soft",
          "warning",
          "warning-soft",
          "danger",
          "danger-soft",
          "info",
        ].map((name) => [name, token(name)]),
      ),
    };
    const fg = tokens[foreground as keyof typeof tokens];
    const bg = tokens[background as keyof typeof tokens];
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("control and focus indicators meet 3:1 UI contrast", () => {
    const control = token("control");
    expect(contrast(control, "#ffffff")).toBeGreaterThanOrEqual(3);
    expect(contrast(control, token("paper"))).toBeGreaterThanOrEqual(3);
    expect(contrast(control, token("canvas"))).toBeGreaterThanOrEqual(3);
    expect(contrast(token("forest"), token("paper"))).toBeGreaterThanOrEqual(3);
    expect(contrast(token("forest"), token("canvas"))).toBeGreaterThanOrEqual(3);
    expect(contrast(token("lime"), token("forest"))).toBeGreaterThanOrEqual(3);
    expect(contrast(token("lime"), token("forest-deep"))).toBeGreaterThanOrEqual(3);
  });

  it("dark-surface paper copy at 75% opacity or higher stays readable", () => {
    for (const background of ["#174437", "#0f3127", "#143b30", "#0c2820", "#0b251e"]) {
      for (const alpha of [0.75, 0.8]) {
        const blended = blend(token("paper"), background, alpha);
        expect(contrast(blended, background)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("reduced-motion preferences disable animations and smooth scrolling", () => {
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("animation-duration: 0.01ms !important");
    expect(css).toContain("scroll-behavior: auto");
  });
});

describe("owned UI source contrast hygiene", () => {
  function collectFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (
          entry.name === "ebay" ||
          entry.name === "api" ||
          entry.name === "node_modules"
        ) {
          return [];
        }
        return collectFiles(full);
      }
      return /\.(tsx|ts)$/.test(entry.name) ? [full] : [];
    });
  }

  it("does not use low-opacity paper text on dark surfaces in owned files", () => {
    const files = [
      ...collectFiles(path.join(root, "src/app")),
      ...collectFiles(path.join(root, "src/components")),
      ...collectFiles(path.join(root, "src/features/inventory/components")),
    ];
    const offenders: string[] = [];
    for (const file of files) {
      const source = fs.readFileSync(file, "utf8");
      for (const match of source.matchAll(/text-paper\/(\d+)/g)) {
        if (Number(match[1]) < 75) {
          offenders.push(`${path.relative(root, file)}: text-paper/${match[1]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
