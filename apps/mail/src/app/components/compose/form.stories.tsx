import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within, waitFor } from "storybook/test";
import { ComposeForm, type DraftPlace, SaveStatus } from "./form";
import { RichEditor } from "../editor";

const meta = {
  title: "App/Compose form",
  component: ComposeForm,
  args: {
    discardHref: "#",
    children: (
      <>
        <input name="to" aria-label="To" className="h-11 w-full border-b bg-transparent px-5 text-sm outline-none" />
        <input name="subject" aria-label="Subject" className="h-11 w-full border-b bg-transparent px-5 text-sm outline-none" />
        <RichEditor />
      </>
    ),
  },
} satisfies Meta<typeof ComposeForm>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {};

/** Enter in a field never sends the message: only the Send button does. */
export const EnterDoesNotSend: Story = {
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    let sent = 0;
    canvasElement.querySelector("form")!.addEventListener("submit", () => sent++);
    await step("Enter in To and in Subject", async () => {
      await userEvent.type(canvas.getByLabelText("To"), "anna@example.com{Enter}");
      await userEvent.type(canvas.getByLabelText("Subject"), "Hello{Enter}");
      await expect(sent).toBe(0);
    });
    await step("the Send button", async () => {
      await userEvent.click(canvas.getByRole("button", { name: "Send" }));
      await expect(sent).toBe(1);
    });
  },
};

const draft: DraftPlace = { userId: "u1", mailboxId: "hello", id: null, version: null, files: [], mode: null, originalId: null };

/** Written in a draft: what's typed is saved a moment after a pause, and the composer says so. */
export const SavesAsYouWrite: Story = {
  args: { draft },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await step("type a subject", async () => {
      await userEvent.type(canvas.getByLabelText("Subject"), "Lunch");
    });
    await step("it's saved", async () => {
      await waitFor(() => expect(canvas.getByText("Saved")).toBeVisible(), { timeout: 5000 });
    });
  },
};

/** Files are added to the draft as they're chosen, and can be taken out. */
export const WithFiles: Story = {
  args: {
    draft: {
      ...draft,
      id: "d1",
      version: 3,
      files: [
        { id: "f1", filename: "report.pdf", content_type: "application/pdf", size: 482_000 },
        { id: "f2", filename: "photo.jpg", content_type: "image/jpeg", size: 1_900_000 },
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText(/report\.pdf/)).toBeVisible());
    await waitFor(() => expect(canvas.getByRole("button", { name: "Remove photo.jpg" })).toBeVisible());
  },
};

/** Discarding a message with something in it asks first. */
export const DiscardAsks: Story = {
  args: { draft },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByLabelText("Subject"), "Something");
    await userEvent.click(canvas.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(within(document.body).getByText("Discard this message?")).toBeVisible());
  },
};

/** Deleted from the Drafts list in another window: nothing is saved until Keep it brings it back. */
export const DeletedFromList: Story = {
  args: { draft: { ...draft, id: "deleted-1", version: 2 } },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await step("typing finds it deleted", async () => {
      await userEvent.type(canvas.getByLabelText("Subject"), "Still here");
      await waitFor(() => expect(canvas.getByText(/deleted from Drafts/)).toBeVisible(), { timeout: 5000 });
    });
    await step("Keep it saves it again", async () => {
      await userEvent.click(canvas.getByRole("button", { name: "Keep it" }));
      await waitFor(() => expect(canvas.getByText("Saved")).toBeVisible(), { timeout: 5000 });
      await expect(canvas.queryByText(/deleted from Drafts/)).toBeNull();
    });
  },
};

/** Each state of the line next to Send. */
export const SaveStates: StoryObj<typeof SaveStatus> = {
  render: () => (
    <div className="grid gap-3 p-4">
      <SaveStatus state="saving" />
      <SaveStatus state="saved" />
      <SaveStatus state="failed" />
      <SaveStatus state="conflict" />
      <SaveStatus state="deleted" />
    </div>
  ),
};
