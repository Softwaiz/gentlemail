import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { DnsRecord } from "@/lib/senders";
import { NewMailbox } from "./new";

/* Admin → Mailboxes → New mailbox: the mailbox, then how it sends. Made-up people and domains. */

const records: DnsRecord[] = [
  ...["k3x7", "p9qa", "zt2m"].map((tk): DnsRecord => ({ kind: "dkim", type: "CNAME", name: `${tk}._domainkey.example.org`, value: `${tk}.dkim.amazonses.com`, status: "pending" })),
  { kind: "mail_from_mx", type: "MX", name: "bounce.example.org", value: "10 feedback-smtp.eu-west-1.amazonses.com", status: "pending" },
];

const meta = {
  title: "Admin/New mailbox",
  component: NewMailbox,
  args: {
    domains: [{ name: "example.com", ready: true }, { name: "example.org", ready: false }],
    members: [{ id: "u2", name: "Malik Member", email: "malik@example.com" }],
    taken: ["hello@example.com"],
    connected: true,
  },
  decorators: [(Story) => <div className="p-6"><Story /></div>],
} satisfies Meta<typeof NewMailbox>;
export default meta;
type Story = StoryObj<typeof meta>;

const dialogIn = async (el: HTMLElement) => within(await within(el.ownerDocument.body).findByRole("dialog"));
async function fill(el: HTMLElement, local: string) {
  await userEvent.click(within(el).getByRole("button", { name: "New mailbox" }));
  const dialog = await dialogIn(el);
  await userEvent.type(dialog.getByPlaceholderText("hello"), local);
  await userEvent.type(dialog.getByPlaceholderText("Acme Support"), "Max");
  await userEvent.click(dialog.getByRole("button", { name: "Next" }));
  return dialog;
}

/** An address that exists is caught before the second step. */
export const FirstStep: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await fill(canvasElement, "hello");
    await waitFor(() => expect(dialog.getByText("hello@example.com already exists.")).toBeVisible());
  },
};
/** How it sends: nothing is created until the button here, and Back keeps what was filled in. */
export const Sending: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await fill(canvasElement, "max");
    await expect(dialog.getByRole("radio", { name: "Amazon SES" })).toBeChecked();
    await userEvent.click(dialog.getByRole("button", { name: "Back" }));
    await expect(dialog.getByPlaceholderText("hello")).toHaveValue("max");
    await userEvent.click(dialog.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Create mailbox" })).toBeVisible());
  },
};
/** SES isn't connected: it says the mail goes out through Cloudflare. */
export const SendingWithoutSes: Story = {
  args: { connected: false },
  play: async ({ canvasElement }) => {
    const dialog = await fill(canvasElement, "max");
    await waitFor(() => expect(dialog.getByText("This mailbox's mail goes out through Cloudflare")).toBeVisible());
    await expect(dialog.getByRole("radio", { name: "Cloudflare" })).toBeChecked();
  },
};
/** Created, on a domain SES hasn't verified: the button goes to its DNS records. */
export const CreatedDnsLeft: Story = {
  args: { initial: { id: "b1", address: "max@example.org", send_via: "ses", connected: true, status: "pending", records } },
  play: async ({ canvasElement }) => {
    const link = (await dialogIn(canvasElement)).getByRole("link", { name: "Set up DNS records" });
    await expect(link).toHaveAttribute("href", "/admin/mailboxes/b1/sending#dns");
    await waitFor(() => expect(link).toHaveFocus());
  },
};
/** Created, with nothing left to do: straight to the mailbox. */
export const Created: Story = {
  args: { initial: { id: "b1", address: "max@example.com", send_via: "ses", connected: true, status: "verified", records: [] } },
  play: async ({ canvasElement }) => {
    await expect((await dialogIn(canvasElement)).getByRole("link", { name: "Open the mailbox" })).toHaveAttribute("href", "/mb/b1/inbox");
  },
};
