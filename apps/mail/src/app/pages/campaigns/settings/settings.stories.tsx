import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within, waitFor } from "storybook/test";
import type { DnsRecord, Sender } from "@/lib/senders";
import type { DoNotSendRow } from "@/data/do-not-send/query";
import { DoNotSendView, SendersView, SesReports } from "./views";

/* Campaigns → Settings: Senders, Do not send, and the bounce reports' line. Made-up domains and fixed dates. */

const at = Date.UTC(2026, 11, 4, 9, 30);
const records = (domain: string, status: DnsRecord["status"]): DnsRecord[] => [
  ...["k3x7", "p9qa", "zt2m"].map((tk): DnsRecord => ({ kind: "dkim", type: "CNAME", name: `${tk}._domainkey.${domain}`, value: `${tk}.dkim.amazonses.com`, status })),
  { kind: "mail_from_mx", type: "MX", name: `bounce.${domain}`, value: "10 feedback-smtp.eu-west-1.amazonses.com", status },
  { kind: "mail_from_spf", type: "TXT", name: `bounce.${domain}`, value: '"v=spf1 include:amazonses.com ~all"', status },
  { kind: "dmarc", type: "TXT", name: `_dmarc.${domain}`, value: '"v=DMARC1; p=none;"', status: "recommended" },
];
const pending: Sender = {
  id: "s1",
  email: "news@news.example.com",
  name: "Example updates",
  domain: "news.example.com",
  status: "pending",
  records: records("news.example.com", "pending"),
  checked_at: at,
  created_at: at,
  updated_at: at,
};
const verified: Sender = { ...pending, id: "s2", email: "hello@mail.example.org", name: "", domain: "mail.example.org", status: "verified", records: records("mail.example.org", "ok") };

const meta = {
  title: "Campaigns/Settings: Senders",
  component: SendersView,
  args: { senders: [pending, verified], connected: true, wholeDomains: [] },
} satisfies Meta<typeof SendersView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One sender waiting for its DNS records, one verified (it can send a test). Each record has Copy for its name and value. */
export const Senders: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText("Waiting for DNS")).toBeVisible());
    await waitFor(() => expect(canvas.getByText("Verified")).toBeVisible());
    await waitFor(() => expect(canvas.getByText("k3x7._domainkey.news.example.com")).toBeVisible());
    await expect(canvas.getAllByRole("button", { name: "Send a test" })).toHaveLength(1);
  },
};

/** New sender opens a dialog asking for the From address and name, recommending a subdomain. */
export const NewSender: Story = {
  args: { senders: [] },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(within(canvasElement).getAllByRole("button", { name: "New sender" })[0]);
    const dialog = within(await page.findByRole("dialog"));
    await waitFor(() => expect(dialog.getByRole("textbox", { name: /^From address/ })).toBeVisible());
    await waitFor(() => expect(dialog.getByText(/news\.example\.com/)).toBeVisible());
  },
};

/** No sender yet: a picture and how to add one. */
export const NoSenders: Story = {
  args: { senders: [] },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText("No senders yet.")).toBeVisible());
  },
};

/** SES not connected: New sender is off, and it says why. */
export const NotConnected: Story = {
  args: { senders: [], connected: false },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText("Amazon SES isn't connected")).toBeVisible());
    for (const b of within(canvasElement).getAllByRole("button", { name: "New sender" })) await expect(b).toBeDisabled();
  },
};

/** A sender on a whole domain: a gentle note recommending a subdomain. */
export const WholeDomain: Story = {
  args: { senders: [{ ...pending, email: "news@example.com", domain: "example.com", records: records("example.com", "pending") }], wholeDomains: ["example.com"] },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText(/This is a whole domain/)).toBeVisible());
  },
};

const rows: DoNotSendRow[] = [
  { email: "gone@example.org", reason: "bounce", detail: "smtp; 550 5.1.1 user unknown", created_at: at },
  { email: "angry@example.net", reason: "complaint", detail: "abuse", created_at: at - 86400e3 },
  { email: "asked@example.com", reason: "manual", detail: "Asked us by phone", created_at: at - 3 * 86400e3 },
];

/** Do not send: address, reason, when and detail, with a round red button to remove each. */
export const DoNotSend: StoryObj<typeof DoNotSendView> = {
  render: (args) => <DoNotSendView {...args} />,
  args: { rows, total: 3, q: "", page: 1, pages: 1 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText("Bounced")).toBeVisible());
    await waitFor(() => expect(canvas.getByText("Complained")).toBeVisible());
    await waitFor(() => expect(canvas.getByRole("button", { name: "Remove gone@example.org" })).toBeVisible());
  },
};

/** Searched, on page 2 of 3. */
export const DoNotSendPaged: StoryObj<typeof DoNotSendView> = {
  render: (args) => <DoNotSendView {...args} />,
  args: { rows: rows.slice(0, 1), total: 120, q: "example", page: 2, pages: 3 },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("link", { name: "Page 2" })).toHaveAttribute("aria-current", "page");
  },
};

/** Nobody on the list yet. */
export const DoNotSendEmpty: StoryObj<typeof DoNotSendView> = {
  render: (args) => <DoNotSendView {...args} />,
  args: { rows: [], total: 0, q: "", page: 1, pages: 1 },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText("Nobody is on the list.")).toBeVisible());
  },
};

/** Bounce reports, waiting for SNS to confirm the subscription. */
export const ReportsWaiting: StoryObj<typeof SesReports> = {
  render: (args) => <SesReports {...args} />,
  args: { connected: true, events: { configurationSet: "gentlemail-mail-example-com", topicArn: "arn:aws:sns:eu-west-1:111122223333:gentlemail-mail-example-com", endpoint: "https://mail.example.com/hooks/ses", confirmed: false, setUpAt: at } },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText("Waiting for Amazon SNS")).toBeVisible());
  },
};

/** Bounce reports on. */
export const ReportsOn: StoryObj<typeof SesReports> = {
  render: (args) => <SesReports {...args} />,
  args: { ...ReportsWaiting.args, events: { ...ReportsWaiting.args!.events!, confirmed: true } } as React.ComponentProps<typeof SesReports>,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByRole("button", { name: "Set up again" })).toBeVisible());
  },
};

/** Not set up yet. */
export const ReportsOff: StoryObj<typeof SesReports> = {
  render: (args) => <SesReports {...args} />,
  args: { connected: true, events: null },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText("Not set up")).toBeVisible());
  },
};
