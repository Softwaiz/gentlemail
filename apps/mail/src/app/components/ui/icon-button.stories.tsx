import type { Meta, StoryObj } from "@storybook/react-vite";
import { Archive, Settings, Trash2 } from "lucide-react";
import { IconButton } from "./icon-button";

const meta = {
  title: "Foundations/Icon button",
  component: IconButton,
  parameters: { layout: "centered" },
  args: { label: "Archive", children: <Archive /> },
} satisfies Meta<typeof IconButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Small: Story = { args: { size: "sm" } };
export const Danger: Story = { args: { label: "Trash", danger: true, children: <Trash2 /> } };
export const LinkToTheOpenPage: Story = { args: { label: "Mailbox settings", href: "#", current: true, children: <Settings /> } };
