import type { Meta, StoryObj } from "@storybook/react-vite";
import { FolderArt } from "./folder-art";

const meta = {
  title: "App/Folder art",
  component: FolderArt,
  parameters: { layout: "centered" },
  args: { scene: "inbox" },
  argTypes: { scene: { control: "select", options: ["inbox", "sent", "drafts", "archive", "spam", "trash", "contacts", "search"] } },
} satisfies Meta<typeof FolderArt>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Inbox: Story = {};
export const Sent: Story = { args: { scene: "sent" } };
export const Drafts: Story = { args: { scene: "drafts" } };
export const Archive: Story = { args: { scene: "archive" } };
export const Spam: Story = { args: { scene: "spam" } };
export const Trash: Story = { args: { scene: "trash" } };
export const Contacts: Story = { args: { scene: "contacts" } };
export const Search: Story = { args: { scene: "search" } };
