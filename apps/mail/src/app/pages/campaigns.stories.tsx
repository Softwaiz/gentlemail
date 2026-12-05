import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import type { CampaignEditorProps } from "@/app/components/campaign-editor";
import { type CampaignItem, CampaignView, CampaignsView } from "./campaigns-views";

/* Campaigns: the list and the editor. Made-up people, lists and dates. */

const campaigns: CampaignItem[] = [
  { id: "c3", name: "December newsletter", subject: "What's new this month", status: "draft", lists: "Product updates", sent: 0, total: 0, date: "Dec 4" },
  { id: "c2", name: "Launch week", subject: "Introducing campaigns", status: "sending", lists: "Product updates, Beta testers", sent: 150, total: 1240, date: "Dec 2" },
  { id: "c1", name: "November newsletter", subject: "November in GentleMail", status: "done", lists: "Product updates", sent: 1198, total: 1198, date: "Nov 28" },
];

const templates = [
  { id: "newsletter", name: "Newsletter issue", description: "A greeting, a few stories and a sign-off." },
  { id: "announcement", name: "Announcement", description: "One piece of news, and where to see it." },
  { id: "invitation", name: "Invitation", description: "An event: what, when, where, and a button to say yes." },
];

const meta = {
  title: "Pages/Campaigns",
  component: CampaignsView,
  args: { campaigns, templates, page: 1, pages: 1 },
} satisfies Meta<typeof CampaignsView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Every campaign in a table: its subject, status, lists and how many were sent. */
export const AllCampaigns: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link", { name: "December newsletter" })).toHaveAttribute("href", "/campaigns/c3");
    await expect(canvas.getByText("150 / 1,240")).toBeVisible();
  },
};

/** No campaign yet: the drawing, and New campaign, which asks for a name and what to start from. */
export const NoCampaigns: Story = {
  args: { campaigns: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("No campaigns yet.")).toBeVisible();
    await userEvent.click(canvas.getAllByRole("button", { name: /New campaign/ })[0]);
    const dialog = within(document.body).getByRole("dialog");
    await expect(within(dialog).getByRole("radio", { name: /Blank/ })).toBeChecked();
    await expect(within(dialog).getByRole("radio", { name: /Invitation/ })).toBeVisible();
  },
};

export const Phone: Story = { globals: { viewport: { value: "mobile1" } } };

const editor: CampaignEditorProps = {
  campaign: { id: "c3", name: "December newsletter", senderId: "s1", replyMailboxId: null, defaultLanguage: "en", headerImage: "", headerImageSrc: "", batchSize: null, intervalMinutes: null },
  versions: [
    { language: "en", subject: "What's new this month", preview: "Three things we think you'll like.", html: '<p>Hi {{first_name | "there"}},</p><p>Here\'s what happened this month.</p>', buttonLabel: "Read more", buttonUrl: "https://example.com/blog" },
    { language: "fr", subject: "Les nouveautés du mois", preview: "", html: '<p>Bonjour {{first_name | "à vous"}},</p>', buttonLabel: "", buttonUrl: "" },
  ],
  lists: [
    { id: "l1", name: "Product updates", subscribed: 1240 },
    { id: "l2", name: "Beta testers", subscribed: 86 },
  ],
  chosen: ["l1"],
  senders: [
    { value: "none", label: "None" },
    { value: "s1", label: "GentleMail updates <news@news.example.com>" },
  ],
  mailboxes: [
    { value: "none", label: "None" },
    { value: "mb1", label: "hello@example.com" },
    { value: "mb2", label: "support@example.com" },
  ],
  languages: [
    { value: "en", label: "English" },
    { value: "fr", label: "Français" },
  ],
  fields: [{ key: "company", label: "Company" }],
  recipients: 1240,
  people: [{ value: "p1", label: "Anna Diallo <anna@example.test>" }],
  pace: { batchSize: 50, intervalMinutes: 15, maxBatch: 100, minInterval: 1 },
  listName: "Product updates",
  senderName: "GentleMail updates",
  editable: true,
};

/** A draft: what's left before it can be sent, then the editor with its English and French versions. */
export const Editor: StoryObj<typeof CampaignView> = {
  render: (args) => <CampaignView {...args} />,
  args: { status: "draft", problems: ["no_reply", "no_postal_address"], editor },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Choose the mailbox replies go to.")).toBeVisible();
    await expect(canvas.getByText("1,240 people")).toBeVisible();
    await userEvent.click(canvas.getByRole("tab", { name: /Français/ }));
    await expect(canvas.getByDisplayValue("Les nouveautés du mois")).toBeVisible();
  },
};

/** Everything set: ready to send. */
export const Ready: StoryObj<typeof CampaignView> = {
  render: (args) => <CampaignView {...args} />,
  args: { status: "draft", problems: [], editor: { ...editor, campaign: { ...editor.campaign, replyMailboxId: "mb1" } } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Ready to send.")).toBeVisible();
  },
};
