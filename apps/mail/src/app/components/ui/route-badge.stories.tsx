import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { RouteBadge } from "./route-badge";

const meta = {
  title: "Foundations/Route badge",
  component: RouteBadge,
  parameters: { layout: "centered" },
  args: { via: "ses" },
} satisfies Meta<typeof RouteBadge>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ThroughSes: Story = {};
/** SES couldn't send it, Cloudflare did. */
export const FellBack: Story = { args: { via: "cloudflare", fellBack: true } };
/** The usual way, in an open email. */
export const ThroughCloudflare: Story = { args: { via: "cloudflare", always: true } };
/** The usual way, in a list: nothing to say. */
export const ThroughCloudflareInAList: Story = {
  args: { via: "cloudflare" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByText(/Cloudflare/)).toBeNull();
  },
};
