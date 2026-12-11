import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { MailProvider } from "./mail-context";
import { ThreadBar } from "./thread-actions";

/** The bar above an open email, with Mute among its round buttons. */
const meta = {
  title: "Mail/Conversation bar",
  component: ThreadBar,
  args: { folder: "inbox", mute: { mailboxId: "hello", threadId: "t1", muted: false } },
  decorators: [
    (Story) => (
      <MailProvider mailboxId="hello" folder="inbox" scope="thread" items={[]} showFolder={false}>
        <div className="bg-background text-foreground"><Story /></div>
      </MailProvider>
    ),
  ],
} satisfies Meta<typeof ThreadBar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** In the inbox: Mute stops notifications for this conversation, for you only. */
export const Inbox: Story = {
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("button", { name: "Mute" })).toHaveAttribute("aria-pressed", "false");
  },
};

export const Muted: Story = {
  args: { mute: { mailboxId: "hello", threadId: "t1", muted: true } },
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
