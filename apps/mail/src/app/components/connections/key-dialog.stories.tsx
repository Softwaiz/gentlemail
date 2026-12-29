import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within, waitFor } from "storybook/test";
import { AccessSummary } from "./access-summary";
import { type AccessTargets, EditKeyAccessDialog, NewKeyDialog } from "./key-dialog";

const targets: AccessTargets = {
  domains: [{ id: "d1", name: "acme.test" }],
  mailboxes: [
    { id: "m1", address: "hello@acme.test" },
    { id: "m2", address: "billing@acme.test" },
  ],
};
const lists = [
  { id: "l1", name: "Product updates" },
  { id: "l2", name: "Events" },
];

const meta = {
  title: "Admin/API keys",
  component: NewKeyDialog,
  args: { targets, lists },
} satisfies Meta<typeof NewKeyDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A new key: mailboxes first, then Lists with Read and Write. Write on every list locks each list's own box. */
export const NewKey: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(within(canvasElement).getByRole("button", { name: "New key" }));
    await userEvent.click(await page.findByRole("checkbox", { name: "All lists: Write" }));
    await expect(page.getByRole("checkbox", { name: /Events: Write: included by a broader line/ })).toBeDisabled();
    await expect(page.getByRole("checkbox", { name: "Events: Read" })).toBeEnabled();
  },
};

/** A key that only adds signups to one list: editing it shows that line ticked, and no mailbox. */
export const EditSignupKey: StoryObj<typeof EditKeyAccessDialog> = {
  render: (args) => <EditKeyAccessDialog {...args} />,
  args: { keyId: "k1", name: "Website sign-up", targets, initial: {}, lists, listInitial: { "list:l1": { read: false, write: true } } },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Edit access" }));
    await expect(await page.findByRole("checkbox", { name: "Product updates: Write" })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Product updates: Read" })).not.toBeChecked();
    await expect(page.getByRole("checkbox", { name: "All mailboxes: Read" })).not.toBeChecked();
  },
};

/** The Access column: mail lines, then lists, three at most. */
export const Summary: StoryObj<typeof AccessSummary> = {
  render: (args) => <AccessSummary {...args} />,
  args: {
    grants: [{ target_type: "domain", target_id: "d1", can_read: 1, can_organize: 0, can_send: 1, can_contacts_read: 0, can_contacts_write: 0 }],
    names: new Map([["domain:d1", "All of acme.test"]]),
    listGrants: [
      { list_id: "l1", can_read: 0, can_write: 1 },
      { list_id: "", can_read: 1, can_write: 0 },
      { list_id: "gone", can_read: 1, can_write: 1 },
    ],
    lists: new Map(lists.map((l) => [l.id, l.name])),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText("All lists")).toBeVisible());
    await waitFor(() => expect(canvas.getByText("+1 more")).toBeVisible());
  },
};

/** On a small phone the dialog is taller than the screen: it scrolls, and Create key stays at the bottom edge. */
export const NewKeyOnSmallPhone: Story = {
  globals: { viewport: { value: "mobile1" } },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: /New key/ }));
    const content = document.querySelector<HTMLElement>("[data-slot=dialog-content]")!;
    await expect(content.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
    const create = within(content).getByRole("button", { name: "Create key" });
    await expect(create.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
    content.scrollTop = content.scrollHeight;
    await expect(create.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
  },
};

/** A key that writes draft campaigns: Campaigns is ticked, apart from the mailboxes and lists. */
export const EditCampaignsKey: StoryObj<typeof EditKeyAccessDialog> = {
  render: (args) => <EditKeyAccessDialog {...args} />,
  args: { keyId: "k2", name: "Newsletter writer", targets, initial: {}, lists, listInitial: {}, campaignsInitial: true },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Edit access" }));
    await expect(await page.findByRole("checkbox", { name: /Campaigns/ })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "All lists: Write" })).not.toBeChecked();
  },
};
