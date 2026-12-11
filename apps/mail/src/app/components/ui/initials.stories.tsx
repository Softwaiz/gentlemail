import type { Meta, StoryObj } from "@storybook/react-vite";
import { Initials } from "./initials";

const meta = {
  title: "Foundations/Initials",
  component: Initials,
  parameters: { layout: "centered" },
  args: { letters: "AL" },
} satisfies Meta<typeof Initials>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Quiet: Story = {};
export const Unread: Story = { args: { tone: "unread" } };
export const Me: Story = { args: { tone: "me", letters: "RR" } };
export const OneCharacter: Story = { args: { letters: "李" } };
