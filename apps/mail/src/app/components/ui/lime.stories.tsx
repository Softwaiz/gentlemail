import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";

const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;
// Written out so Tailwind finds each class.
const fill: Record<(typeof SHADES)[number], string> = {
  50: "bg-lime-50", 100: "bg-lime-100", 200: "bg-lime-200", 300: "bg-lime-300", 400: "bg-lime-400", 500: "bg-lime-500",
  600: "bg-lime-600", 700: "bg-lime-700", 800: "bg-lime-800", 900: "bg-lime-900", 950: "bg-lime-950",
};

/** The lime in eleven shades; 300 is the brand lime. */
const meta = {
  title: "Foundations/Lime",
  render: () => (
    <div className="m-4 grid gap-6">
      <div className="grid grid-cols-11 gap-2">
        {SHADES.map((n) => (
          <div key={n} className="grid gap-1 text-xs">
            <div className={`h-14 rounded-md border ${fill[n]}`} data-shade={n} />
            <span className="font-medium tabular-nums">{n}</span>
          </div>
        ))}
      </div>
      <div className="flex gap-3">
        <span className="rounded-md bg-lime-100 px-3 py-2 text-sm font-semibold text-lime-800">100 with 800 text</span>
        <span className="rounded-md bg-lime-200 px-3 py-2 text-sm font-semibold text-lime-800">200 with 800 text</span>
        <span className="rounded-md bg-lime px-3 py-2 text-sm font-semibold text-lime-ink">The brand lime</span>
      </div>
    </div>
  ),
} satisfies Meta;
export default meta;

export const Shades: StoryObj = {
  play: async ({ canvasElement }) => {
    const swatch = (n: number) => getComputedStyle(canvasElement.querySelector(`[data-shade="${n}"]`)!).backgroundColor;
    await expect(swatch(300)).toBe("rgb(235, 255, 1)");
    await expect(new Set(SHADES.map(swatch)).size).toBe(SHADES.length);
  },
};
