import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { MailboxContacts } from "./mailbox-contacts";

const meta = {
  title: "Admin/Who sees contacts",
  component: MailboxContacts,
  args: {
    id: "hello",
    who: "members",
    people: [
      { id: "u1", name: "Karim Haddad", email: "karim@northwind.example", sees: 1 },
      { id: "u2", name: "Mei Tanaka", email: "mei@acme.example", sees: 0 },
    ],
  },
  globals: { language: "en" },
} satisfies Meta<typeof MailboxContacts>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Choosing "some others" opens the people to tick. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.queryByRole("checkbox")).toBeNull();
    await userEvent.click(c.getByRole("radio", { name: /some others/ }));
    await waitFor(() => expect(c.getByRole("checkbox", { name: /Karim/ })).toBeChecked());
    await expect(c.getByRole("checkbox", { name: /Mei/ })).not.toBeChecked();
  },
};
export const SomeOthers: Story = { args: { who: "people" } };
export const EveryoneHasAccess: Story = { args: { who: "people", people: [] } };
