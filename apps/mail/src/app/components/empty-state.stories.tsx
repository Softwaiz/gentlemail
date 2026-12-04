import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { EmptyState, NoAssistantArt, NoKeyArt, NoWebhookArt } from "./empty-state";

const meta = {
  title: "API & webhooks/Empty state", component: EmptyState,
  args: { art: <NoWebhookArt />, title: "No webhooks yet.", hint: "Add one with New webhook below: when mail arrives or is sent, we POST a signed event to your URL, ready to start a workflow." },
} satisfies Meta<typeof EmptyState>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Webhooks: Story = { play: async ({ canvasElement }) => { await expect(within(canvasElement).getByText("No webhooks yet.")).toBeVisible(); } };
export const Keys: Story = { args: { art: <NoKeyArt />, title: "No API keys yet.", hint: "Create one with New key below for each program that sends or reads mail. It's shown only once, so keep it in that program's secrets." } };
export const Assistants: Story = { args: { art: <NoAssistantArt />, title: "No assistant connected yet.", hint: "Add the address above to Claude, ChatGPT or another assistant, then sign in from it. It shows up here, with what it can reach." } };
export const Phone: Story = { globals: { viewport: { value: "mobile1" } } };
