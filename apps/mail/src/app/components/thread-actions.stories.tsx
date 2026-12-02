import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { ThreadToolbar } from "./thread-actions";

const meta = {
  title: "Mail/Conversation toolbar",
  component: ThreadToolbar,
  args: { mailboxId: "hello", threadId: "t1", folder: "inbox", muted: false },
} satisfies Meta<typeof ThreadToolbar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** In the inbox: Mute stops notifications for this conversation, for you only. */
export const Inbox: Story = {
  play: async ({ canvasElement }) => {
    const mute = within(canvasElement).getByRole("button", { name: "Mute" });
    await expect(mute).toHaveAttribute("aria-pressed", "false");
  },
};

export const Muted: Story = {
  args: { muted: true },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("button", { name: "Unmute" })).toHaveAttribute("aria-pressed", "true");
  },
};

/** Sent, Spam and Trash have nothing to mute. */
export const InSpam: Story = {
  args: { folder: "spam" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("button", { name: /Mute/ })).toBeNull();
  },
};
