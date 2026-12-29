import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor, within } from "storybook/test";
import { EmptyState, NoAssistantArt, NoBlockedArt, NoCampaignArt, NoDomainArt, NoKeyArt, NoMailboxArt, NoSenderArt, NoWebhookArt } from "./empty-state";

const meta = {
  title: "API & webhooks/Empty state", component: EmptyState,
  args: { art: <NoWebhookArt />, title: "No webhooks yet.", hint: "Add one with New webhook: when mail arrives or is sent, we POST a signed event to your URL, ready to start a workflow." },
} satisfies Meta<typeof EmptyState>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Webhooks: Story = { play: async ({ canvasElement }) => { await waitFor(() => expect(within(canvasElement).getByText("No webhooks yet.")).toBeVisible()); } };
export const Keys: Story = { args: { art: <NoKeyArt />, title: "No API keys yet.", hint: "Create one with New key for each program that sends or reads mail. It's shown only once, so keep it in that program's secrets." } };
export const Assistants: Story = { args: { art: <NoAssistantArt />, title: "No assistant connected yet.", hint: "Add the address above to Claude, ChatGPT or another assistant, then sign in from it. It shows up here, with what it can reach." } };
export const Domains: Story = { args: { art: <NoDomainArt />, title: "No domains yet.", hint: "Add one with New domain. It must be a zone in this Cloudflare account; you'll get the steps that connect it to Cloudflare Email next." } };
export const Mailboxes: Story = { args: { art: <NoMailboxArt />, title: "No mailboxes yet.", hint: "Create one with New mailbox, then choose who can use it. Mail to its address shows up as soon as it's created." } };
export const Campaigns: Story = { args: { art: <NoCampaignArt />, title: "No campaigns yet.", hint: "Write one with New campaign, from a blank page or a ready template, then send it to one or more lists." } };
export const Phone: Story = { globals: { viewport: { value: "mobile1" } } };
export const Senders: Story = { args: { art: <NoSenderArt />, title: "No senders yet.", hint: "Add one with New sender, on a subdomain such as news.example.com. You'll get the DNS records to add at your DNS provider." } };
export const DoNotSend: Story = { args: { art: <NoBlockedArt />, title: "Nobody is on the list.", hint: "Addresses that bounce for good or complain land here by themselves. You can add one by hand with Add address." } };
