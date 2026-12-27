import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { type DraftItem, DraftsView, ThreadDraft } from "./views";

const items: DraftItem[] = [
  { id: "d1", to: "anna@example.test", subject: "Re: Lunch on Friday", snippet: "Yes, 12:30 works. Shall we try the new place", mode: "reply", threadId: "t1", files: 0, date: "10:42" },
  { id: "d2", to: "", subject: "Quarterly report", snippet: "Here are the numbers for the last three months", mode: null, threadId: null, files: 2, date: "Nov 27" },
  { id: "d3", to: "bob@example.test, carol@example.test", subject: "", snippet: "", mode: "forward", threadId: null, files: 1, date: "Nov 12" },
];

const meta = {
  title: "Pages/Drafts",
  component: DraftsView,
  args: { mailboxId: "hello", address: "hello@acme.test", items },
} satisfies Meta<typeof DraftsView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Newest first; one with no recipient yet, one with no subject. Each opens in the composer. */
export const List: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText("3 drafts, only you see them")).toBeVisible());
    await waitFor(() => expect(canvas.getByText("(no recipient)")).toBeVisible());
    await waitFor(() => expect(canvas.getByText("(no subject)")).toBeVisible());
    await expect(canvas.getAllByRole("link")[0]).toHaveAttribute("href", "/mb/hello/thread/t1?draft=d1");
  },
};

export const Empty: Story = {
  args: { items: [] },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText("No drafts")).toBeVisible());
  },
};

/** Each row has a red trash button (on a computer it shows on hover or focus). The row collapses out and a notice offers Undo. */
export const DeleteOne: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getAllByRole("button", { name: "Delete draft" })[0]);
    await waitFor(() => expect(page.getByText("Draft deleted")).toBeVisible());
    await waitFor(() => expect(canvas.getByText("Re: Lunch on Friday").closest("li")).toHaveAttribute("aria-hidden", "true"));
    await userEvent.click(page.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(canvas.getByText("Re: Lunch on Friday").closest("li")).not.toHaveAttribute("aria-hidden"));
  },
};

/** Selecting rows brings the selection bar in, with Delete in red. */
export const SelectSeveral: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("checkbox", { name: "Select all" }));
    await waitFor(() => expect(canvas.getByText("3 selected")).toBeVisible());
    await userEvent.click(canvas.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(page.getByText("3 drafts deleted")).toBeVisible());
  },
};

/** Deleting fails: the rows come back and the error shows. */
export const DeleteFails: Story = {
  parameters: { server: "fail" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getAllByRole("button", { name: "Delete draft" })[1]);
    await waitFor(() => expect(within(canvasElement.ownerDocument.body).getByText("Something went wrong on the server.")).toBeVisible());
    await waitFor(() => expect(canvas.getByText("Quarterly report").closest("li")).not.toHaveAttribute("aria-hidden"));
  },
};

/** A reply being written, at the end of its conversation. */
export const InConversation: StoryObj<typeof ThreadDraft> = {
  render: () => (
    <div className="max-w-3xl">
      <ThreadDraft mailboxId="hello" draft={items[0]} />
    </div>
  ),
};
