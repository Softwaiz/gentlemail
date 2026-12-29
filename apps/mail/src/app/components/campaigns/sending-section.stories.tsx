import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within, waitFor } from "storybook/test";
import type { SesAccount } from "@/lib/ses";
import { SendingSection } from "./sending-section";

/* The Amazon SES account campaigns are sent through, on Campaigns → Settings. Made-up keys and numbers, fixed dates. */

const regions = ["us-east-1", "eu-west-1", "eu-west-3"];
const sandbox: SesAccount = { region: "eu-west-1", keyEnd: "7QXA", production: false, sendingEnabled: true, max24h: 200, maxPerSecond: 1, sent24h: 3, checkedAt: Date.UTC(2026, 11, 4, 9, 30) };
const production: SesAccount = { ...sandbox, production: true, max24h: 50000, maxPerSecond: 14, sent24h: 1240 };

const meta = {
  title: "Campaigns/Settings: Amazon SES",
  component: SendingSection,
  args: { account: null, canConnect: true, regions, mailboxSends: 412 },
  decorators: [
    (Story) => (
      <div className="max-w-4xl p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SendingSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Not connected: one button, which opens the keys' form in a dialog. */
export const NotConnected: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Connect Amazon SES" }));
    const dialog = within(await page.findByRole("dialog"));
    await waitFor(() => expect(dialog.getByRole("textbox", { name: "Access key ID" })).toBeVisible());
    await waitFor(() => expect(dialog.getByRole("button", { name: "Check and connect" })).toBeVisible());
    // How to make the keys, with the policy to paste and its Copy button.
    await waitFor(() => expect(dialog.getByRole("heading", { name: "How to create the keys" })).toBeVisible());
    await expect(dialog.getByTestId("ses-policy")).toHaveTextContent("ses:GetAccount");
    await waitFor(() => expect(dialog.getByRole("button", { name: /Copy/ })).toBeVisible());
  },
};

/** No SETTINGS_KEY on the Worker: it says why, and nothing can be connected. */
export const NoSettingsKey: Story = {
  args: { canConnect: false },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await waitFor(() => expect(c.getByText("A secret is missing")).toBeVisible());
    await expect(c.getByRole("button", { name: "Connect Amazon SES" })).toBeDisabled();
  },
};

/** Connected, still in the SES sandbox: the way out is one link away. */
export const Sandbox: Story = {
  args: { account: sandbox },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await waitFor(() => expect(c.getByText("In the SES sandbox")).toBeVisible());
    await expect(c.getByRole("link", { name: /Request production access/ })).toHaveAttribute("target", "_blank");
    await waitFor(() => expect(c.getByText("…7QXA")).toBeVisible());
    await expect(c.queryByRole("button", { name: "Connect Amazon SES" })).toBeNull();
  },
};

/** Connected with production access: the limits, and no warning. */
export const Production: Story = {
  args: { account: production },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await waitFor(() => expect(c.getByText("Production")).toBeVisible());
    await waitFor(() => expect(c.getByText("50,000 a day · 14 a second")).toBeVisible());
    await expect(c.queryByText("In the SES sandbox")).toBeNull();
  },
};

/** AWS paused sending (too many bounces or complaints): shown in red. */
export const PausedByAws: Story = {
  args: { account: { ...production, sendingEnabled: false } },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText("AWS paused sending on this account")).toBeVisible());
  },
};

/** Disconnecting asks first, and says nothing changes at AWS. */
export const Disconnect: Story = {
  args: { account: production },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(page.getByText(/Nothing changes at AWS/)).toBeVisible());
  },
};
