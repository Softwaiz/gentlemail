import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { MailboxSettingsTabs, NameSignatureView, SenderRulesView } from "./mailbox-settings-views";

/* Mailbox settings, for the people who use a mailbox. Made-up senders, fixed dates. */

const at = Date.UTC(2026, 11, 4, 9, 30);
const meta = {
  title: "App/Mailbox settings",
  component: MailboxSettingsTabs,
  args: { id: "b1", tab: "signature", blocked: 2, trusted: 0 },
  decorators: [(Story) => <div className="max-w-3xl p-6"><Story /></div>],
} satisfies Meta<typeof MailboxSettingsTabs>;
export default meta;
type Story = StoryObj<typeof meta>;

export const NameAndSignature: Story = {
  render: (args) => (
    <>
      <MailboxSettingsTabs {...args} />
      <NameSignatureView id="b1" name="Sales" look={{ html: "", text: "Rita", line: true, logo: null }} />
    </>
  ),
};
export const Blocked: Story = {
  args: { tab: "blocked" },
  render: (args) => (
    <>
      <MailboxSettingsTabs {...args} />
      <SenderRulesView id="b1" kind="blocked" rules={[{ id: "r1", sender: "offers@spam.example", created_at: at }, { id: "r2", sender: "win@prizes.example", created_at: at }]} />
    </>
  ),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getAllByRole("button", { name: "Remove" })).toHaveLength(2);
  },
};
export const NobodyTrusted: Story = {
  args: { tab: "trusted" },
  render: (args) => (
    <>
      <MailboxSettingsTabs {...args} />
      <SenderRulesView id="b1" kind="trusted" rules={[]} />
    </>
  ),
};
