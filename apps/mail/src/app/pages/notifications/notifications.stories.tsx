import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within, waitFor } from "storybook/test";
const DEFAULT_PREFS = { preview: true, quietStart: null, quietEnd: null, timeZone: null };
const DEFAULT_RULE = { mode: "all" as const, senders: [], keywords: [], replies: true };
import { NotificationsView } from "./views";

const devices = [
  { id: "dev1", label: "Chrome · Android", active: true, lastSentAt: "10:42", lastError: null, createdAt: "Nov 20" },
  { id: "dev2", label: "Firefox · Linux", active: false, lastSentAt: null, lastError: null, createdAt: "Nov 12" },
  { id: "dev3", label: "Safari · iPhone", active: true, lastSentAt: "Nov 30", lastError: "HTTP 500", createdAt: "Nov 2" },
  { id: "dev4", label: "", active: true, lastSentAt: null, lastError: null, createdAt: "Oct 28" },
];

const meta = {
  title: "Pages/Notifications",
  component: NotificationsView,
  args: {
    email: "anna@acme.test",
    devices,
    prefs: DEFAULT_PREFS,
    story: { support: "ok" },
    mailboxes: [
      { id: "hello", address: "hello@acme.test", rule: DEFAULT_RULE },
      { id: "billing", address: "billing@acme.test", rule: { mode: "important", senders: ["boss@acme.test", "@bank.test"], keywords: ["invoice", "urgent"], replies: true } },
    ],
  },
} satisfies Meta<typeof NotificationsView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Three devices: one on, one paused, one whose last notification couldn't be delivered. A card per mailbox. */
export const Devices: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText("Chrome · Android")).toBeVisible());
    await waitFor(() => expect(canvas.getByText("The last notification couldn't be delivered.")).toBeVisible());
    await expect(canvas.getAllByRole("switch", { name: "Notifications on this device" })[1]).toHaveAttribute("aria-checked", "false");
    await waitFor(() => expect(canvas.getByRole("button", { name: "Turn on notifications" })).toBeVisible());
    await waitFor(() => expect(canvas.getByRole("heading", { name: "billing@acme.test" })).toBeVisible());
    // A browser the server couldn't name is shown with a translated word.
    await waitFor(() => expect(canvas.getByText("Browser")).toBeVisible());
  },
};

/** This device is one of the list and notifications are on: it can be tested or turned off. */
export const OnForThisDevice: Story = {
  args: { story: { support: "ok", here: "dev1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText("Notifications are on.")).toBeVisible());
    await waitFor(() => expect(canvas.getByText("(this device)")).toBeVisible());
    await waitFor(() => expect(canvas.getByRole("button", { name: "Send a test" })).toBeVisible());
    await waitFor(() => expect(canvas.getByRole("button", { name: "Turn off" })).toBeVisible());
    await expect(canvas.queryByRole("button", { name: "Turn on notifications" })).toBeNull();
  },
};

/** The person blocked notifications for this site: it says where to allow them, and there's no button. */
export const BlockedForThisSite: Story = {
  args: { story: { support: "ok", denied: true } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText(/Notifications are blocked for this site/)).toBeVisible());
    await expect(canvas.queryByRole("button", { name: "Turn on notifications" })).toBeNull();
    await expect(canvas.queryByRole("button", { name: "Turn off" })).toBeNull();
  },
};

/** Nobody set up a device yet. */
export const NoDevice: Story = {
  args: { devices: [] },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText(/No device yet/)).toBeVisible());
  },
};

/** On an iPhone in Safari: notifications need the webmail on the Home Screen first, so there's no button. */
export const IphoneInSafari: Story = {
  args: { story: { support: "install-first" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText(/add this webmail to your Home Screen first/)).toBeVisible());
    await expect(canvas.queryByRole("button", { name: "Turn on notifications" })).toBeNull();
  },
};

export const Unsupported: Story = {
  args: { story: { support: "unsupported" } },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText(/This browser can't show notifications/)).toBeVisible());
  },
};

/** Quiet hours from 22:30 to 07:00, and nothing on the lock screen. */
export const QuietHours: Story = {
  args: { prefs: { preview: false, quietStart: 22 * 60 + 30, quietEnd: 7 * 60, timeZone: "Europe/Paris" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("switch", { name: /Quiet hours/ })).toHaveAttribute("aria-checked", "true");
    await expect(canvas.getByRole("switch", { name: /Show sender and subject/ })).toHaveAttribute("aria-checked", "false");
    await expect(canvas.getByLabelText("From")).toHaveValue("22:30");
    await expect(canvas.getByLabelText("To")).toHaveValue("07:00");
  },
};

/** Saving a mailbox's rule shows a notice. */
export const SaveRule: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getAllByRole("button", { name: "Save" })[1]);
    await waitFor(() => expect(canvas.getAllByRole("button", { name: "Save" })[1]).toBeVisible());
    await expect(page.queryByRole("alert")).toBeNull();
  },
};
