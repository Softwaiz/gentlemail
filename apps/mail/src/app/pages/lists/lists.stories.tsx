import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { type ListViewProps, type MemberItem, ListView, ListsView } from "./views";

const languages = [
  { value: "en", label: "English" },
  { value: "fr", label: "Français" },
];

/** Anna's orders, as a shop sent them through the API (a Data field, PRD 37). */
const ORDERS = {
  json: JSON.stringify(
    [
      { id: "A-1042", date: "2026-12-01", total: 42.5, items: ["Beeswax candle", "Card"] },
      { id: "A-0987", date: "2026-11-12", total: 18, items: ["Wool scarf"] },
    ],
    null,
    2,
  ),
  bytes: 160,
  cut: false,
};

const members: MemberItem[] = [
  { id: "s1", email: "anna@example.test", firstName: "Anna", lastName: "Diallo", language: "fr", fields: { company: "Acme", seats: 12 }, data: { orders: ORDERS }, status: "subscribed", source: "api", date: "Dec 2" },
  { id: "s2", email: "bob@example.test", firstName: "", lastName: "", language: null, fields: {}, data: {}, status: "pending", source: "page", date: "Dec 1" },
  { id: "s3", email: "carol@example.test", firstName: "Carol", lastName: "", language: "en", fields: {}, data: {}, status: "unsubscribed", source: "manual", date: "Nov 28" },
  { id: "s4", email: "dan@bounce.test", firstName: "Dan", lastName: "Okafor", language: null, fields: {}, data: {}, status: "bounced", source: "import", date: "Nov 20" },
];

const list: ListViewProps = {
  list: { id: "l1", name: "Product updates", description: "What's new in GentleMail, once a month.", confirm: true },
  counts: { subscribed: 1, pending: 1, unsubscribed: 1, bounced: 1 },
  fields: [
    { key: "company", label: "Company", type: "text", position: 0 },
    { key: "seats", label: "Seats", type: "number", position: 1 },
    { key: "orders", label: "Orders", type: "data", position: 2 },
  ],
  members,
  total: 4,
  page: 1,
  pageSize: 50,
  q: "",
  status: null,
  languages,
  sender: {
    current: { id: "snd1", label: "GentleMail updates <news@news.example.com>" },
    options: [
      { value: "snd1", label: "GentleMail updates <news@news.example.com>" },
      { value: "snd2", label: "events@news.example.com" },
    ],
    canChoose: true,
  },
  subscribe: { url: "https://mail.example.com/l/l1", problem: null },
};

const meta = {
  title: "Pages/Lists",
  component: ListsView,
  args: {
    lists: [
      { id: "l1", name: "Product updates", description: "What's new in GentleMail, once a month.", counts: { subscribed: 1240, pending: 18, unsubscribed: 31, bounced: 4 } },
      { id: "l2", name: "Events", description: "", counts: { subscribed: 86, pending: 0, unsubscribed: 0, bounced: 0 } },
    ],
  },
} satisfies Meta<typeof ListsView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Each list as a card: how many are subscribed, and the waiting and the leavers when there are any. */
export const AllLists: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link", { name: /Product updates/ })).toHaveAttribute("href", "/lists/l1");
    await waitFor(() => expect(canvas.getByText("1,240")).toBeVisible());
    await waitFor(() => expect(canvas.getByText("18 waiting")).toBeVisible());
    await expect(canvas.queryByText("0 waiting")).toBeNull();
  },
};

/** No list yet: one button to create the first, which asks for a name, a description and the confirmation choice. */
export const NoLists: Story = {
  args: { lists: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    await waitFor(() => expect(canvas.getByText("No lists yet")).toBeVisible());
    await userEvent.click(canvas.getByRole("button", { name: "New list" }));
    await expect(await page.findByRole("checkbox", { name: /confirm by email/ })).not.toBeChecked();
  },
};

/** One list: counts by status, its subscribers with their status, the fields, and deleting at the bottom in red. */
export const OneList: StoryObj<typeof ListView> = {
  render: (args) => <ListView {...args} />,
  args: list,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText("Anna Diallo")).toBeVisible());
    await expect(canvas.getAllByText("Waiting for confirmation").length).toBeGreaterThan(0);
    await waitFor(() => expect(canvas.getByText("{{company}}")).toBeVisible());
    // Unsubscribe only for people still on it: two of the four.
    await expect(canvas.getAllByRole("button", { name: "Unsubscribe" })).toHaveLength(2);
    await expect(canvas.getAllByRole("button", { name: "Erase" })).toHaveLength(4);
  },
};

/** Adding someone asks them to confirm consent; the list's fields are in the form, typed. */
export const AddSubscriber: StoryObj<typeof ListView> = {
  render: (args) => <ListView {...args} />,
  args: list,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Add subscriber" }));
    await expect(await page.findByRole("checkbox", { name: /agreed to receive this list/ })).not.toBeChecked();
    await expect(page.getByLabelText("Seats")).toHaveAttribute("type", "number");
    await expect(page.queryByRole("group", { name: "Orders" })).toBeNull();
  },
};

/**
 * A Data field (PRD 37) in the edit form: read-only JSON, written through the API. Long, it opens with "Show all";
 * the Add form has no box for it, since there's nothing to show yet.
 */
export const DataField: StoryObj<typeof ListView> = {
  render: (args) => <ListView {...args} />,
  args: list,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await expect(within(canvasElement).getByText("Data")).toBeVisible();
    await userEvent.click(within(canvasElement).getAllByRole("button", { name: "Edit" })[0]);
    const orders = await page.findByRole("group", { name: "Orders" });
    await expect(within(orders).getByText(/A-1042/)).toBeInTheDocument();
    await expect(page.queryByRole("textbox", { name: "Orders" })).toBeNull();
    const more = within(orders).getByRole("button", { name: /Show all \d+ lines/ });
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(more);
    await expect(within(orders).getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
  },
};

/** A short Data value with a line wider than the box: no "Show all", and the box scrolls sideways to the end of it. */
export const DataFieldWide: StoryObj<typeof ListView> = {
  render: (args) => <ListView {...args} />,
  args: {
    ...list,
    members: [
      {
        ...members[0],
        data: { orders: { json: JSON.stringify({ note: `Gift wrap, and a card that says: ${"Merci pour tout, à très bientôt ! ".repeat(12)}END` }, null, 2), bytes: 500, cut: false } },
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(within(canvasElement).getAllByRole("button", { name: "Edit" })[0]);
    const orders = await page.findByRole("group", { name: "Orders" });
    await expect(within(orders).queryByRole("button", { name: /Show all/ })).toBeNull();
    const pre = orders.querySelector("pre")!;
    await waitFor(() => expect(pre.scrollWidth).toBeGreaterThan(pre.clientWidth));
    pre.scrollLeft = pre.scrollWidth;
    await waitFor(() => expect(pre.scrollLeft).toBeGreaterThan(0), { timeout: 1000 });
  },
};

/** One main action; import, export and settings are behind ⋮, and a menu item opens its dialog. */
export const MoreActions: StoryObj<typeof ListView> = {
  render: (args) => <ListView {...args} />,
  args: list,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await expect(within(canvasElement).queryByRole("button", { name: "Settings" })).toBeNull();
    await userEvent.click(within(canvasElement).getByRole("button", { name: "More actions" }));
    await expect((await page.findAllByRole("menuitem")).map((i) => i.textContent)).toEqual(["Import CSV…", "Export CSV", "Settings…"]);
    await expect(page.getByRole("menuitem", { name: "Export CSV" })).toHaveAttribute("download");
    await userEvent.click(page.getByRole("menuitem", { name: "Settings…" }));
    await waitFor(() => expect(page.getByRole("dialog", { name: /settings/ })).toBeVisible());
  },
};

/** Erasing asks for the address to be typed before the red button works. */
export const Erase: StoryObj<typeof ListView> = {
  render: (args) => <ListView {...args} />,
  args: list,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(within(canvasElement).getAllByRole("button", { name: "Erase" })[0]);
    const confirm = await page.findByRole("button", { name: "Erase" });
    await expect(confirm).toBeDisabled();
    await userEvent.type(page.getByLabelText(/Type anna@example.test to confirm/), "anna@example.test");
    await expect(confirm).toBeEnabled();
  },
};

/** Filtered to one status, on page 2 of 3: the filter is marked and every page link keeps it. */
export const FilteredAndPaged: StoryObj<typeof ListView> = {
  render: (args) => <ListView {...args} />,
  args: { ...list, status: "subscribed", q: "acme", total: 120, page: 2, members: members.slice(0, 1) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link", { name: /^Subscribed/ })).toHaveAttribute("aria-current", "page");
    await expect(canvas.getByRole("link", { name: "Previous page" })).toHaveAttribute("href", "/lists/l1?q=acme&status=subscribed#subscribers");
    await expect(canvas.getByRole("link", { name: "Next page" })).toHaveAttribute("href", "/lists/l1?q=acme&status=subscribed&page=3#subscribers");
    await expect(canvas.getByRole("link", { name: "Page 2" })).toHaveAttribute("aria-current", "page");
    await expect(canvas.getByRole("link", { name: "Page 3" })).toHaveAttribute("href", "/lists/l1?q=acme&status=subscribed&page=3#subscribers");
    await waitFor(() => expect(canvas.getByText("120 people")).toBeVisible());
  },
};

/** 52 pages, in the middle: the first, the current one with its neighbours, the last, gaps between. */
export const ManyPages: StoryObj<typeof ListView> = {
  render: (args) => <ListView {...args} />,
  args: { ...list, total: 2600, page: 26, members: members.slice(0, 2) },
  play: async ({ canvasElement }) => {
    const pager = within(within(canvasElement).getByRole("navigation", { name: "Pages" }));
    const shown = pager.getAllByRole("link").map((a) => a.getAttribute("aria-label"));
    await expect(shown).toEqual(["Previous page", "Page 1", "Page 25", "Page 26", "Page 27", "Page 52", "Next page"]);
    await expect(pager.getAllByText("…")).toHaveLength(2);
  },
};

/** On the first page the previous arrow stays in its place, disabled, so the row doesn't move. */
export const FirstOfManyPages: StoryObj<typeof ListView> = {
  render: (args) => <ListView {...args} />,
  args: { ...list, total: 2600, page: 1, members: members.slice(0, 2) },
  play: async ({ canvasElement }) => {
    const pager = within(within(canvasElement).getByRole("navigation", { name: "Pages" }));
    await expect(pager.getByRole("button", { name: "Previous page" })).toBeDisabled();
    await waitFor(() => expect(pager.getByRole("link", { name: "Page 5" })).toBeVisible());
    await expect(pager.getByRole("link", { name: "Page 1" })).toHaveAttribute("aria-current", "page");
  },
};

/** A new list: nobody yet, no search or filters, and a hint on how people arrive. */
export const EmptyList: StoryObj<typeof ListView> = {
  render: (args) => <ListView {...args} />,
  args: { ...list, counts: { subscribed: 0, pending: 0, unsubscribed: 0, bounced: 0 }, members: [], total: 0, fields: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText(/Nobody yet/)).toBeVisible());
    await expect(canvas.queryByRole("search")).toBeNull();
    await waitFor(() => expect(canvas.getByText(/Every subscriber has \{\{email\}\}/)).toBeVisible());
  },
};

/** The subscribe page's link and the form to paste on a site, each with a Copy button. */
export const SubscribePage: StoryObj<typeof ListView> = {
  render: (args) => <ListView {...args} />,
  args: list,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("textbox", { name: "Link" })).toHaveValue("https://mail.example.com/l/l1");
    await waitFor(() => expect(canvas.getByText(/action="https:\/\/mail.example.com\/l\/l1"/)).toBeVisible());
    await expect(canvas.queryByText(/Not accepting subscriptions/)).toBeNull();
  },
};

/** A list that asks for confirmation but has no sender: the page says why it can't take subscriptions yet. */
export const SubscribePageClosed: StoryObj<typeof ListView> = {
  render: (args) => <ListView {...args} />,
  args: { ...list, sender: { current: null, options: [], canChoose: true }, subscribe: { url: "https://mail.example.com/l/l1", problem: "no_sender" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText(/Not accepting subscriptions yet/)).toBeVisible());
    await waitFor(() => expect(canvas.getByText(/The list has no sender/)).toBeVisible());
  },
};

/** In settings, an admin picks the sender among verified ones. */
export const ChooseSender: StoryObj<typeof ListView> = {
  render: (args) => <ListView {...args} />,
  args: list,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(within(canvasElement).getByRole("button", { name: "More actions" }));
    await userEvent.click(await page.findByRole("menuitem", { name: "Settings…" }));
    const dialog = within(await page.findByRole("dialog", { name: /settings/ }));
    await expect(dialog.getByRole("combobox", { name: "Sender" })).toHaveTextContent("GentleMail updates <news@news.example.com>");
  },
};

/** No verified sender yet: settings say so and point to Campaigns → Settings. */
export const NoSenderYet: StoryObj<typeof ListView> = {
  render: (args) => <ListView {...args} />,
  args: { ...list, sender: { current: null, options: [], canChoose: true } },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(within(canvasElement).getByRole("button", { name: "More actions" }));
    await userEvent.click(await page.findByRole("menuitem", { name: "Settings…" }));
    await expect(await page.findByRole("link", { name: "Open Campaigns → Settings" })).toHaveAttribute("href", "/campaigns/settings/senders");
  },
};

/** Someone with the Campaigns right who isn't an admin sees the sender, without a choice. */
export const SenderForMembers: StoryObj<typeof ListView> = {
  render: (args) => <ListView {...args} />,
  args: { ...list, sender: { ...list.sender, canChoose: false } },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(within(canvasElement).getByRole("button", { name: "More actions" }));
    await userEvent.click(await page.findByRole("menuitem", { name: "Settings…" }));
    await waitFor(() => expect(page.getByText(/Only admins choose it/)).toBeVisible());
    await expect(page.queryByRole("combobox", { name: "Sender" })).toBeNull();
  },
};
