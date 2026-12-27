import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within, waitFor } from "storybook/test";
import { CampaignDefaultsSection } from "./defaults";

/* Campaigns → Settings: the postal address, the default language and the pace. Made-up address. */

const meta = {
  title: "Campaigns/Settings: defaults",
  component: CampaignDefaultsSection,
  args: {
    value: { postalAddress: "", language: "en", batchSize: 50, intervalMinutes: 15, maxBatch: 100, minInterval: 1 },
    languages: [
      { value: "en", label: "English" },
      { value: "fr", label: "Français" },
    ],
  },
  decorators: [
    (Story) => (
      <div className="max-w-4xl p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof CampaignDefaultsSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A new instance: no postal address yet, the default pace of 50 every 15 minutes. */
export const FirstTime: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByDisplayValue("50")).toBeVisible());
    await waitFor(() => expect(canvas.getByDisplayValue("15")).toBeVisible());
  },
};

export const Filled: Story = {
  args: { value: { postalAddress: "Example Ltd\n1 Main Street\n75001 Paris, France", language: "fr", batchSize: 20, intervalMinutes: 10, maxBatch: 50, minInterval: 5 } },
};
