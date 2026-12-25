import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { TestSendDialog } from "./campaign";

/** Send a test, from the builder: what's on screen is saved first, then sent to the addresses given. */
const meta = {
  title: "Campaigns/Builder/Send a test",
  component: TestSendDialog,
  args: { campaignId: "c3", email: "anna@example.com", saveNow: async () => true, onClose: () => {} },
} satisfies Meta<typeof TestSendDialog>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {
  play: async () => {
    const dialog = within(document.body).getByRole("dialog");
    await expect(within(dialog).getByRole("textbox", { name: /Send a test to/ })).toHaveValue("anna@example.com");
    await expect(within(dialog).getByRole("button", { name: /Send test/ })).toBeEnabled();
  },
};
