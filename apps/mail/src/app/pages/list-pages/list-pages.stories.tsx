import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within, waitFor } from "storybook/test";
import { ConfirmView, InvalidLinkView, ListNotFoundView, SubscribeView, ThanksView, TooManyView, UnsubscribeView } from "./views";

const languages = [
  { value: "en", label: "English" },
  { value: "fr", label: "Français" },
];
const list = { id: "l1", name: "GentleMail updates", description: "What's new in GentleMail, once a month. No tracking, no ads." };
const values = { email: "", firstName: "", lastName: "", language: "en" };

const meta = {
  title: "Pages/List pages",
  component: SubscribeView,
  parameters: { layout: "fullscreen" },
  args: { list, state: "open", values, languages },
} satisfies Meta<typeof SubscribeView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The public subscribe page: the list's name and description, email, optional names, and the language detected. */
export const Subscribe: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByRole("heading", { name: "GentleMail updates" })).toBeVisible());
    await expect(canvas.getByRole("textbox", { name: "Email" })).toBeRequired();
    await expect(canvas.getByRole("combobox", { name: "Emails in" })).toHaveTextContent("English");
    await waitFor(() => expect(canvas.getByRole("button", { name: "Subscribe" })).toBeVisible());
  },
};

/** A typo in the address: the form comes back filled in, with the error. */
export const WrongEmail: Story = {
  args: { values: { ...values, email: "anna@", firstName: "Anna" }, error: "Enter a valid email address." },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("alert")).toHaveTextContent("Enter a valid email address.");
    await expect(canvas.getByRole("textbox", { name: "Email" })).toHaveAttribute("aria-invalid", "true");
  },
};

/** Posted from another site with Turnstile on: one more step here. */
export const OneMoreStep: Story = {
  args: { values: { ...values, email: "anna@example.test" }, verify: true },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText(/One more step/)).toBeVisible());
  },
};

/** The list asks for confirmation and can't send it yet: no form. */
export const Closed: Story = {
  args: { state: "closed" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText(/isn't accepting subscriptions yet/)).toBeVisible());
    await expect(canvas.queryByRole("textbox")).toBeNull();
  },
};

export const ThanksConfirm: StoryObj<typeof ThanksView> = {
  render: () => <ThanksView list={list} confirm />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByRole("heading", { name: "Check your inbox" })).toBeVisible());
  },
};

export const ThanksNoConfirm: StoryObj<typeof ThanksView> = {
  render: () => <ThanksView list={list} confirm={false} />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByRole("heading", { name: "Thank you" })).toBeVisible());
  },
};

/** Without a way to send confirmation emails: someone who left is told to ask, not to check their inbox. */
export const ThanksNoConfirmNoEmail: StoryObj<typeof ThanksView> = {
  render: () => <ThanksView list={list} confirm={false} canEmail={false} />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText(/ask whoever runs the list/)).toBeVisible());
  },
};

/** The link from the email: nothing changes until the button is pressed. */
export const ConfirmAsk: StoryObj<typeof ConfirmView> = {
  render: () => <ConfirmView state="ask" list={list} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByRole("heading", { name: "Confirm your subscription" })).toBeVisible());
    await waitFor(() => expect(canvas.getByRole("button", { name: "Confirm my subscription" })).toBeVisible());
  },
};

export const Confirmed: StoryObj<typeof ConfirmView> = {
  render: () => <ConfirmView state="confirmed" list={list} />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByRole("heading", { name: "You're subscribed" })).toBeVisible());
  },
};

/** An old link: a button to subscribe again. */
export const ConfirmExpired: StoryObj<typeof ConfirmView> = {
  render: () => <ConfirmView state="expired" list={list} />,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("link", { name: "Subscribe again" })).toHaveAttribute("href", "/l/l1");
  },
};

export const InvalidLink: StoryObj<typeof InvalidLinkView> = { render: () => <InvalidLinkView /> };
export const ListNotFound: StoryObj<typeof ListNotFoundView> = { render: () => <ListNotFoundView /> };
export const TooMany: StoryObj<typeof TooManyView> = { render: () => <TooManyView /> };

const unsubscribe = {
  token: "tok",
  list: { id: "l1", name: "GentleMail updates" },
  email: "anna@example.test",
  active: true,
  others: [{ id: "l2", name: "GentleMail events" }],
  language: "fr",
  languages,
};

/** Leave this list (red), or every list from the same sender; and the language emails come in. */
export const Unsubscribe: StoryObj<typeof UnsubscribeView> = {
  render: () => <UnsubscribeView {...unsubscribe} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByRole("button", { name: "Leave GentleMail updates" })).toBeVisible());
    await waitFor(() => expect(canvas.getByRole("button", { name: "Leave every list from this sender" })).toBeVisible());
    await waitFor(() => expect(canvas.getByText(/GentleMail events/)).toBeVisible());
  },
};

/** On one list only: no "every list" button. */
export const UnsubscribeOneList: StoryObj<typeof UnsubscribeView> = {
  render: () => <UnsubscribeView {...unsubscribe} others={[]} />,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("button", { name: "Leave every list from this sender" })).toBeNull();
  },
};

export const Left: StoryObj<typeof UnsubscribeView> = {
  render: () => <UnsubscribeView {...unsubscribe} left={{ all: false, names: ["GentleMail updates"] }} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByRole("heading", { name: "You've left GentleMail updates" })).toBeVisible());
    await expect(canvas.getByRole("link", { name: "Subscribe again" })).toHaveAttribute("href", "/l/l1");
  },
};

export const LeftEveryList: StoryObj<typeof UnsubscribeView> = {
  render: () => <UnsubscribeView {...unsubscribe} left={{ all: true, names: ["GentleMail updates", "GentleMail events"] }} />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByRole("heading", { name: "You've left every list from this sender" })).toBeVisible());
  },
};

export const AlreadyLeft: StoryObj<typeof UnsubscribeView> = {
  render: () => <UnsubscribeView {...unsubscribe} active={false} others={[]} />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByRole("heading", { name: "You're not on GentleMail updates" })).toBeVisible());
  },
};
