import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { AddContact, AddContactPanel, type Person } from "./add-contact";
import { floating } from "./ui/floating";

const claire: Person = { name: "Claire Dubois", address: "claire@client.example", contact: null };
const bob: Person = { name: "", address: "bob@client.example", contact: null };
const elodie: Person = { name: "Elodie Martin", address: "e.martin@studio.example", contact: null };
const anna: Person = { name: "Anna L.", address: "anna@acme.example", contact: "Anna Lopez" };

const meta = {
  title: "App/Add contact",
  component: AddContactPanel,
  args: { mailboxId: "hello", people: [claire], onDone: () => {} },
  decorators: [(Story) => <div className={`w-[360px] overflow-hidden ${floating}`}><Story /></div>],
} satisfies Meta<typeof AddContactPanel>;
export default meta;
type Story = StoryObj<typeof meta>;

/** One person: only their name to check. */
export const OnePerson: Story = {};

/** Several: the sender is ticked; ticking another opens their name. */
export const Several: Story = {
  args: { people: [claire, bob, elodie, anna] },
  globals: { language: "en" },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole("checkbox", { name: /bob@client/ }));
    await expect(c.getAllByRole("textbox")).toHaveLength(2);
    await expect(c.getByRole("button", { name: "Add 2 contacts" })).toBeEnabled();
  },
};

/** Someone with the same name is a contact already. */
export const SameName: Story = { args: { people: [elodie] } };

export const AllSaved: Story = { args: { people: [anna] } };

/** Choosing which contact gets the address. */
export const ExistingContact: Story = {
  globals: { language: "en" },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole("button", { name: "Add to an existing contact" }));
    await waitFor(() => expect(c.getByText("Karim Haddad")).toBeInTheDocument());
  },
};

/** The server refuses: the names typed stay. */
export const Fails: Story = {
  parameters: { server: "fail" },
  globals: { language: "en" },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole("button", { name: "Add contact" }));
    await waitFor(() => expect(c.getByRole("alert")).toBeInTheDocument());
  },
};

/** Its button, with the popover (or, on a narrow screen, the sheet). Saving turns it into a tick. */
export const FromItsButton: Story = {
  decorators: [(Story) => <div className="flex min-h-96 justify-end"><Story /></div>],
  render: function Button() {
    const [open, setOpen] = useState(false);
    return <AddContact mailboxId="hello" people={[claire, bob]} open={open} onOpenChange={setOpen} />;
  },
  globals: { language: "en" },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Add contact" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Add contact" })).toBeInTheDocument());
  },
};
