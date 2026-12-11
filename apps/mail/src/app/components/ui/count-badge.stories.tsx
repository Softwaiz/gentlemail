import type { Meta, StoryObj } from "@storybook/react-vite";
import { CountBadge } from "./count-badge";

const meta = {
  title: "Foundations/Count badge",
  component: CountBadge,
  parameters: { layout: "centered" },
  args: { count: 10 },
} satisfies Meta<typeof CountBadge>;

export default meta;
type Story = StoryObj<typeof meta>;

export const UnreadInAnInbox: Story = { args: { strong: true } };
export const Quiet: Story = { args: { count: 2, label: "2 drafts" } };
