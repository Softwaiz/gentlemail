import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { ContactsMenu } from "./contacts-menu";

/* ⋮ on the Contacts page: import from a file, export as one. */

const meta = {
  title: "App/Contacts menu",
  component: ContactsMenu,
  args: { mailboxId: "hello", empty: false },
  globals: { language: "en" },
  decorators: [(Story) => <div className="flex min-h-96 justify-end p-6"><Story /></div>],
} satisfies Meta<typeof ContactsMenu>;
export default meta;
type Story = StoryObj<typeof meta>;

const body = within(document.body);
const openImport = async (canvasElement: HTMLElement) => {
  await userEvent.click(within(canvasElement).getByRole("button", { name: "Import and export" }));
  await userEvent.click(await body.findByRole("menuitem", { name: "Import contacts…" }));
  return body.findByRole("dialog", { name: "Import contacts" });
};
const choose = (dialog: HTMLElement, csv: string) => userEvent.upload(dialog.querySelector<HTMLInputElement>("input[type=file]")!, new File([csv], "people.csv", { type: "text/csv" }));
const csv = "Name,Email\nAnna Lopez,anna@acme.example\nÉlodie Martin,elodie@new.example\nOmar Diallo,omar@acme.example\nJune Park,june@acme.example\n";

export const Menu: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Import and export" }));
    await expect(await body.findAllByRole("menuitem")).toHaveLength(3);
  },
};

/** Nobody saved yet: only Import. */
export const NobodySaved: Story = {
  args: { empty: true },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Import and export" }));
    await expect(await body.findAllByRole("menuitem")).toHaveLength(1);
  },
};

/** What the file would do, before anything is saved. */
export const Review: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await openImport(canvasElement);
    await choose(dialog, csv);
    await expect(await within(dialog).findByRole("button", { name: "Import 3 people" })).toBeEnabled();
    await expect(await within(dialog).findByText("Omar Diallo")).toBeInTheDocument();
  },
};

/** Someone has more addresses than a contact holds: said before importing. */
export const NoRoom: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await openImport(canvasElement);
    await choose(dialog, `${csv}Karim Haddad,karim@more.example\n`);
    await expect(await within(dialog).findByText(/1 person has more addresses than their contact can hold \(20\)/)).toBeInTheDocument();
    await expect(within(dialog).getByText("Contact full")).toBeInTheDocument();
  },
};

export const Imported: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await openImport(canvasElement);
    await choose(dialog, csv);
    await userEvent.click(await within(dialog).findByRole("button", { name: "Import 3 people" }));
    await waitFor(() => expect(within(dialog).getByText("Done. They're in your contacts.")).toBeInTheDocument());
  },
};

export const WrongFile: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await openImport(canvasElement);
    await choose(dialog, "Colour,Size\nred,3\n");
    await expect(await within(dialog).findByRole("alert")).toHaveTextContent("no column for names");
  },
};
