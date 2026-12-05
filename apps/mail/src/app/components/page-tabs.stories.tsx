import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { PageTabs } from "./page-tabs";

const tabs = (active: string) =>
  [
    { href: "/admin/api/keys", label: "API keys", count: 10 },
    { href: "/admin/api/assistants", label: "Connected assistants", count: 5 },
    { href: "/admin/api/webhooks", label: "Webhooks", count: 15 },
    { href: "/admin/api/reference", label: "Quick reference" },
  ].map((t) => ({ ...t, active: t.href.endsWith(active) }));

const meta = {
  title: "API & webhooks/Tabs",
  component: PageTabs,
  args: { tabs: tabs("keys"), label: "API & webhooks sections" },
  decorators: [
    (Story) => (
      <div className="p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof PageTabs>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Links, one marked as the current page, with counts. */
export const Keys: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole("link", { name: /API keys/ })).toHaveAttribute("aria-current", "page");
    await expect(c.getByRole("link", { name: /Webhooks/ })).toHaveAttribute("href", "/admin/api/webhooks");
    await expect(c.getByRole("link", { name: /Webhooks/ })).not.toHaveAttribute("aria-current");
  },
};

/** On a phone the row scrolls sideways, and the open tab (the last one here) is scrolled into view. */
export const PhoneLastTab: Story = {
  args: { tabs: tabs("reference") },
  globals: { viewport: { value: "mobile1" } },
  decorators: [
    (Story) => (
      <div className="w-[320px]">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const row = canvasElement.querySelector("nav > div") as HTMLElement;
    await expect(row.scrollWidth).toBeGreaterThan(row.clientWidth);
    await expect(row.scrollLeft).toBeGreaterThan(0);
  },
};
