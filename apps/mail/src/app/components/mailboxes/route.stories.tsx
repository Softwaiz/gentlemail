import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within, waitFor } from "storybook/test";
import type { MailboxSending } from "@/lib/route";
import type { DnsRecord } from "@/lib/senders";
import { MailboxRouteSection } from "./route";

/* Whether a mailbox's mail goes out through Cloudflare or Amazon SES, on Admin → Mailboxes → Manage → Sending. */

const records: DnsRecord[] = [
  ...["k3x7", "p9qa", "zt2m"].map((tk): DnsRecord => ({ kind: "dkim", type: "CNAME", name: `${tk}._domainkey.example.com`, value: `${tk}.dkim.amazonses.com`, status: "pending" })),
  { kind: "mail_from_mx", type: "MX", name: "bounce.example.com", value: "10 feedback-smtp.eu-west-1.amazonses.com", status: "pending" },
];
const ready: MailboxSending = { id: "b1", address: "max@example.com", send_via: "cloudflare", connected: true, status: "verified", records };

const meta = {
  title: "Admin/Mailbox route",
  component: MailboxRouteSection,
  args: { sending: ready, fallbacks: [] },
  decorators: [(Story) => <div className="max-w-3xl p-6"><Story /></div>],
} satisfies Meta<typeof MailboxRouteSection>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Ready: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole("radio", { name: "Cloudflare" })).toBeChecked();
    await expect(c.getByRole("radio", { name: "Amazon SES" })).toBeEnabled();
  },
};
export const ThroughSes: Story = { args: { sending: { ...ready, send_via: "ses" } } };

/** SES chosen, its domain not verified yet: the records to add. Cloudflare sends meanwhile. */
export const WaitingForDns: Story = {
  args: { sending: { ...ready, send_via: "ses", status: "pending" } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await waitFor(() => expect(c.getByText("k3x7._domainkey.example.com")).toBeVisible());
    await waitFor(() => expect(c.getByRole("button", { name: "Check again" })).toBeVisible());
  },
};
/** What's missing, with the way to it. */
export const NotConnected: Story = {
  args: { sending: { ...ready, connected: false, status: null, records: [] } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole("radio", { name: "Amazon SES" })).toBeDisabled();
    await expect(c.getByRole("link", { name: "Connect Amazon SES" })).toHaveAttribute("href", "/campaigns/settings");
  },
};

/** SES couldn't send: Cloudflare did, and admins are told why. */
export const FellBack: Story = {
  args: {
    sending: { ...ready, send_via: "ses" },
    fallbacks: [
      { reason: "keys", count: 12, last: Date.UTC(2026, 11, 16, 9, 30) },
      { reason: "quota", count: 3, last: Date.UTC(2026, 11, 15, 18, 5) },
    ],
  },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText("15 messages went out through Cloudflare instead of Amazon SES")).toBeVisible());
  },
};
