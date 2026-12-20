import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { RecipientField } from "./recipient-field";

const meta = {
  title: "App/Recipient field",
  component: RecipientField,
  args: { name: "to", label: "To", className: "h-11 w-full bg-transparent px-5 text-sm outline-none" },
  decorators: [
    (Story) => (
      <form className="m-4 min-h-96 rounded-2xl bg-card" aria-label="Message">
        <Story />
        <input name="cc" aria-label="Cc" defaultValue="Karim Haddad <karim@northwind.example>" className="h-11 w-full bg-transparent px-5 text-sm outline-none" />
      </form>
    ),
  ],
} satisfies Meta<typeof RecipientField>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A few letters are enough; the arrows and Enter choose, and the next person can be typed at once. */
export const Keyboard: Story = {
  play: async ({ canvasElement, step }) => {
    const field = within(canvasElement).getByRole("combobox") as HTMLInputElement;
    const body = within(document.body);
    await step("without the accent", async () => {
      await userEvent.type(field, "elo");
      await expect(await body.findAllByRole("option")).toHaveLength(2);
    });
    await step("the second address", async () => {
      await userEvent.keyboard("{ArrowDown}{Enter}");
      await expect(field).toHaveValue("Élodie Martin <elodie.martin@home.example>, ");
      await waitFor(() => expect(body.queryByRole("listbox")).toBeNull());
    });
    await step("someone else, with Tab", async () => {
      await userEvent.type(field, "ann");
      await body.findByRole("option", { name: /Anna Lopez/ });
      await userEvent.keyboard("{Tab}");
      await expect(field).toHaveValue("Élodie Martin <elodie.martin@home.example>, Anna Lopez <anna@acme.example>, ");
      await expect(field).toHaveFocus();
    });
  },
};

/** An address typed in full is what's kept, whoever else it looks like. */
export const FullAddress: Story = {
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("combobox") as HTMLInputElement;
    await userEvent.type(field, "mei@acme.ex");
    await within(document.body).findByRole("listbox");
    await userEvent.keyboard("{Enter}");
    await expect(field).toHaveValue("mei@acme.ex");
  },
};

/** Someone already in Cc isn't proposed again; a click chooses. */
export const AlreadyThere: Story = {
  play: async ({ canvasElement, step }) => {
    const field = within(canvasElement).getByRole("combobox") as HTMLInputElement;
    const body = within(document.body);
    await step("already in Cc", async () => {
      await userEvent.type(field, "kar");
      await body.findByText("Already in this message.", { selector: "p" });
      await expect(body.queryByRole("option")).toBeNull();
    });
    await step("a click", async () => {
      await userEvent.clear(field);
      await userEvent.type(field, "mei");
      await userEvent.click(await body.findByRole("option", { name: /Mei Tanaka/ }));
      await expect(field).toHaveValue("Mei Tanaka <mei@acme.example>, ");
    });
  },
};

/** The list opens with the first letter, before the server has answered. */
export const Searching: Story = {
  parameters: { server: "slow" },
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("combobox") as HTMLInputElement;
    await userEvent.type(field, "a");
    await waitFor(() => expect(document.querySelector("[data-radix-popper-content-wrapper] .skeleton")).toBeVisible(), { timeout: 500 });
    await expect(field).toHaveAttribute("aria-expanded", "false");
  },
};

/** Nobody has this name: said, until the address is whole. */
export const Nobody: Story = {
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("combobox") as HTMLInputElement;
    const body = within(document.body);
    await userEvent.type(field, "zoe");
    await expect(await body.findByText("No contact matches. Type the full address.", { selector: "p" })).toBeInTheDocument();
    await userEvent.type(field, "@new.example");
    await waitFor(() => expect(document.querySelector("[data-radix-popper-content-wrapper]")).toBeNull());
  },
};

/** The server doesn't answer: the list says so, and the field works as a plain one. */
export const Failing: Story = {
  parameters: { server: "fail" },
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("combobox") as HTMLInputElement;
    await userEvent.type(field, "some");
    await within(document.body).findByText(/Couldn't search your contacts/, { selector: "p" });
    await userEvent.type(field, "one@else.example");
    await expect(field).toHaveValue("someone@else.example");
  },
};
