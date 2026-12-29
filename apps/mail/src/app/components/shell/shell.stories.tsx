import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import type { SwitcherGroup } from "@/lib/db";
import type { UpdateNews } from "@/lib/updates";
import { type ListItem, MailProvider } from "../mail/context";
import { MessageList } from "../mail/message-list";
import { PageHeader, ShellView } from "./view";

/** Made-up mailboxes over two domains, one of them turned off. */
const groups: SwitcherGroup[] = [
  {
    domain: "acme.test",
    mailboxes: [
      { id: "hello", address: "hello@acme.test", name: "Acme", unread: 3, active: true },
      { id: "billing", address: "billing@acme.test", name: "Billing", unread: 0, active: true },
      { id: "old", address: "old-support@acme.test", name: "Old support", unread: 0, active: false },
    ],
  },
  {
    domain: "softwaiz.test",
    mailboxes: [{ id: "ada", address: "ada@softwaiz.test", name: "Ada Lovelace", unread: 12, active: true }],
  },
];

const admin = { name: "Ada Lovelace", email: "ada@softwaiz.test", role: "admin" as const, language: null };
const member = { name: "Grace Hopper", email: "grace@acme.test", role: "member" as const, language: null };

const Placeholder = () => (
  <>
    <PageHeader title="Inbox" sub="hello@acme.test" />
    <div className="grid h-64 place-items-center rounded-lg border border-dashed text-sm text-muted-foreground">The page goes here</div>
  </>
);

const meta = {
  title: "App/Sidebar and frame",
  component: ShellView,
  parameters: { toaster: false }, // the frame has its own
  args: {
    user: admin,
    groups,
    mailboxId: "hello",
    folder: "inbox",
    unread: { inbox: 3, archive: 1, spam: 2, trash: 0 },
    children: <Placeholder />,
  },
  argTypes: {
    folder: { control: "select", options: ["inbox", "sent", "drafts", "archive", "spam", "trash", "settings", "admin", "security"] },
    children: { control: false },
  },
} satisfies Meta<typeof ShellView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Inbox: Story = {};

/** Sent never gets a badge, even with unread mail in it. */
export const SentSelected: Story = { args: { folder: "sent", unread: { inbox: 3, sent: 5 } } };
/** Drafts sit under Sent, with how many this person has in the mailbox. */
export const DraftsSelected: Story = {
  args: { folder: "drafts", drafts: 2 },
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole("link", { name: /Drafts/ });
    await expect(link).toHaveAttribute("aria-current", "page");
    await waitFor(() => expect(within(link).getByLabelText("2 drafts")).toBeVisible());
  },
};
export const SettingsSelected: Story = { args: { folder: "settings" } };
export const AdminSelected: Story = { args: { folder: "admin", mailboxId: undefined } };
export const NoUnread: Story = { args: { unread: {} } };

/** A lot of unread mail: the badge shows the full number, there is no "99+" today. */
export const ManyUnread: Story = { args: { unread: { inbox: 1234, spam: 87, archive: 99 } } };

/** A member: no Admin, no API & webhooks, no version, and no Lists. */
export const Member: Story = {
  args: { user: member, groups: [groups[0]] },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("link", { name: "Lists" })).toBeNull();
  },
};

/** A member an admin gave the Campaigns right: Lists, and still no Admin. */
export const MemberWithLists: Story = {
  args: { user: { ...member, campaigns: true }, groups: [groups[0]], folder: "lists", mailboxId: undefined },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link", { name: "Lists" })).toHaveAttribute("aria-current", "page");
    await expect(canvas.queryByRole("link", { name: "Admin" })).toBeNull();
  },
};

/** Signed in, but no mailbox to open yet. */
export const NoMailbox: Story = { args: { user: member, groups: [], mailboxId: undefined, folder: undefined } };

export const LongAddress: Story = {
  args: {
    groups: [
      {
        domain: "a-very-long-subdomain.example-company.test",
        mailboxes: [
          {
            id: "long",
            address: "customer-support-and-billing-questions@a-very-long-subdomain.example-company.test",
            name: "Customer support and billing questions",
            unread: 4,
            active: true,
          },
        ],
      },
    ],
    mailboxId: "long",
  },
};

/** In French, the language saved on the account. */
export const French: Story = { args: { user: { ...admin, language: "fr" } }, globals: { language: "fr" } };

export const WithMessage: Story = { args: { flash: { msg: "Settings saved." } } };
export const WithError: Story = { args: { flash: { err: "That mailbox is turned off. Turn it on to send from it." } } };

/** Opens the mailbox switcher: both domains, the turned-off mailbox dimmed. */
export const SwitcherOpen: Story = {
  globals: { language: "en", viewport: { value: "desktop" } }, // the check reads the English labels; on a phone the switcher is in the menu
  play: async ({ canvasElement }) => {
    // By its role: the phone bar has a switcher too, hidden on a computer.
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Switch mailbox" }));
    // A mailbox that was turned off is still listed, and says so.
    await waitFor(() => expect(screen.getByText("old-support@acme.test, turned off")).toBeVisible());
  },
};

/* ---------- A new version ---------- */

const news: UpdateNews = {
  current: "0.7.2",
  later: false,
  releases: [
    { version: "0.9.0", date: "2026-12-10", sections: { Added: ["Snoozing a conversation until a date."], Security: ["Sign-in links expire sooner."] } },
    { version: "0.8.0", date: "2026-12-01", sections: { Added: ["Formatted signatures, with a logo."], Upgrading: ["Migration 0011_signatures.sql. Until it's applied, mailbox settings can't be saved."] } },
  ],
};

/** A newer version, not seen yet: opens by itself, with the steps of every release skipped. */
export const NewVersion: Story = {
  args: { update: news },
  globals: { language: "en" },
  play: async () => {
    const dialog = await screen.findByRole("dialog", { name: "GentleMail 0.9.0 is available" });
    await expect(dialog).toHaveTextContent("0011_signatures.sql");
    await expect(dialog).toHaveTextContent("security changes");
    await userEvent.click(within(dialog).getByRole("button", { name: "Later" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

/** Closed before: only the line by the version, which opens it again. */
export const NewVersionLater: Story = { args: { update: { ...news, later: true } } };

/** While writing a message (no sidebar item selected): it doesn't open by itself. */
export const NewVersionWhileWriting: Story = { args: { update: news, folder: undefined } };

/** Members are never told, whatever the page is given. */
export const NewVersionMember: Story = { args: { update: news, user: member } };

export const NewVersionPhone: Story = { args: { update: news }, globals: { viewport: { value: "phone" } } };

/* ---------- On a phone ---------- */

export const Phone: Story = { globals: { viewport: { value: "phone" } } };

/** The menu opened from the top bar, items coming in one after another. */
export const PhoneMenuOpen: Story = {
  globals: { language: "en", viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByLabelText("Open menu"));
    // Checks the menu is open, not how far its slide-in animation has got.
    await expect(canvas.getByLabelText("Open menu")).toHaveAttribute("aria-expanded", "true");
    await expect(canvas.getByRole("dialog", { name: "Menu" })).toBeInTheDocument();
  },
};

/* ---------- With real content ---------- */

const threads: ListItem[] = [
  ["Ada Lovelace", "Quarterly numbers", "09:41", true],
  ["Grace Hopper", "Lunch on Friday?", "Yesterday", true],
  ["Linus Torvalds", "Re: the build is red", "Nov 19", false],
  ["Margaret Hamilton", "Invoice 2026-114", "Nov 18", false],
].map(([who, subject, date, unread], n) => ({
  key: `t${n}`,
  threadId: `t${n}`,
  folder: "inbox",
  who: who as string,
  initials: (who as string).slice(0, 1),
  subject: subject as string,
  snippet: "Here are the figures you asked for. Let me know if anything looks off.",
  date: date as string,
  unread: unread as boolean,
  starred: n === 1,
  attachments: n === 3,
  count: n === 0 ? 3 : 1,
}));

/** The sidebar around the message list. Not yet the inbox page itself: pages/mailbox/index.tsx isn't split, so its header and search are missing. */
export const WithMessageList: Story = {
  args: { bleed: true, children: <MailProvider mailboxId="hello" folder="inbox" scope="thread" items={threads}><MessageList /></MailProvider> },
};
export const WithMessageListOnPhone: Story = { ...WithMessageList, globals: { viewport: { value: "phone" } } };
