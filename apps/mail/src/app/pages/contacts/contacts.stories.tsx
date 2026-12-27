import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { ContactBook } from "@/app/components/contacts/book";
import { ContactView } from "./views";

const people = [
  { id: "c1", name: "Anna Lopez", company: "Acme", emails: "anna@acme.example" },
  { id: "c5", name: "Arthur Penn", company: "", emails: "arthur@studio.example" },
  { id: "c2", name: "Élodie Martin", company: "", emails: "elodie@brindille.example, elodie.martin@home.example" },
  { id: "c3", name: "Karim Haddad", company: "Northwind", emails: "karim@northwind.example" },
  { id: "c6", name: "Reception", company: "Northwind", emails: "" },
];
const saved = { contacts: people, total: people.length };

const anna = (
  <ContactView
    mailboxId="hello"
    contact={{ id: "c1", name: "Anna Lopez", emails: ["anna@acme.example", "anna@home.example"], phone: "+33 1 23 45 67 89", company: "Acme", note: "Buys 40 seats.\nPrefers a call in the morning." }}
    by={{ name: "Rita Reviewer", date: "Nov 27" }}
    exchanges={[
      { mailboxId: "hello", elsewhere: null, threadId: "t1", folder: "inbox", sent: false, subject: "Quote for 40 seats", snippet: "Hi, just checking in on the quote", date: "10:42", unread: true, attachments: true },
      { mailboxId: "support", elsewhere: "support@acme.test", threadId: "t2", folder: "sent", sent: true, subject: "", snippet: "Your invoice is attached", date: "Nov 12", unread: false, attachments: false },
    ]}
    more
  />
);

/* A mailbox's contacts: the list, and the open one beside it as in the inbox. */
const meta = {
  title: "Pages/Contacts",
  component: ContactBook,
  args: { mailboxId: "hello", address: "hello@acme.test", saved, openId: null, children: null },
} satisfies Meta<typeof ContactBook>;

export default meta;
type Story = StoryObj<typeof meta>;

/** By name, under their letter; typing finds a name without its accents, an address or a company, at once. */
export const List: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText("5 people")).toBeVisible());
    await userEvent.type(canvas.getByRole("searchbox"), "elo");
    await waitFor(() => expect(canvas.queryByRole("link", { name: /Anna/ })).toBeNull());
    await expect(canvas.getByRole("link", { name: /Élodie Martin/ })).toHaveAttribute("href", "/mb/hello/contacts/c2");
    await userEvent.type(canvas.getByRole("searchbox"), "zz");
    await waitFor(() => expect(canvas.getByText("Nothing found")).toBeVisible());
    await userEvent.click(canvas.getByRole("button", { name: "Clear the search" }));
    await waitFor(() => expect(canvas.getByRole("link", { name: /Karim Haddad/ })).toBeVisible());
  },
};

/** How to reach them, what's noted, and the emails exchanged; one is in another mailbox the reader opens. */
export const Open: Story = { args: { openId: "c1", children: anna } };

export const Empty: Story = { args: { saved: { contacts: [], total: 0 } } };

/** Several addresses, each with its own field. An error keeps what was typed. */
export const NewContact: Story = {
  parameters: { server: "fail" },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(page.getByRole("button", { name: "New contact" }));
    await userEvent.type(await page.findByLabelText("Name"), "Zoé Roux");
    await userEvent.click(page.getByRole("button", { name: "Another address" }));
    await expect(await page.findByLabelText("Email address 2")).toHaveFocus();
    await userEvent.click(page.getAllByRole("button", { name: "Remove this address" })[0]);
    await waitFor(() => expect(page.getByLabelText("Email address")).toBeVisible());
    await userEvent.click(page.getByRole("button", { name: "Add contact" }));
    await waitFor(() => expect(page.getByText("Something went wrong on the server.")).toBeVisible());
    await expect(page.getByLabelText("Name")).toHaveValue("Zoé Roux");
  },
};
