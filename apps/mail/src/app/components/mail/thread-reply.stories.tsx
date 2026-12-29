import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within, waitFor } from "storybook/test";
import { ThreadReply } from "./thread-reply";

/* The end of a conversation: Reply, Reply all and Forward open the composer right there. */

const meta = {
  title: "App/Reply in a conversation",
  component: ThreadReply,
  args: { mailboxId: "hello", userId: "u1", replyTo: "m1", forward: "m1" },
  decorators: [(Story) => <div className="max-w-3xl p-8">{<Story />}</div>],
} satisfies Meta<typeof ThreadReply>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Buttons: Story = {};

/** Reply opens the composer under the conversation, addressed and quoted; the buttons step aside. */
export const ReplyInline: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("link", { name: "Reply" }));
    await waitFor(() => expect(canvas.getByDisplayValue("Anna <anna@example.test>")).toBeVisible());
    await waitFor(() => expect(canvas.getByText("Lunch on Friday? 12:30 at the usual place.")).toBeVisible());
    await expect(canvas.queryByRole("link", { name: "Reply all" })).toBeNull();
  },
};

/** From the Drafts folder: the conversation opens with its draft reply open. */
export const OpensItsDraft: Story = {
  args: { draftId: "d1" },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByDisplayValue("Quarterly report")).toBeVisible());
  },
};
