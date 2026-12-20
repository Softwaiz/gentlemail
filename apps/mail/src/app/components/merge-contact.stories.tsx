import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { MergePanel } from "./merge-contact";

/* The same person saved twice: find the other contact, see both together, merge. */

const meta = {
  title: "App/Merge contacts",
  component: MergePanel,
  args: { mailboxId: "hello", contact: { id: "c9", name: "Elodie M.", emails: ["elodie.m@work.example"] }, onDone: fn() },
  globals: { language: "en" },
  decorators: [(Story) => <div className="w-80 rounded-2xl bg-popover shadow-lg"><Story /></div>],
} satisfies Meta<typeof MergePanel>;
export default meta;
type Story = StoryObj<typeof meta>;

const pick = async (canvasElement: HTMLElement) => {
  const c = within(canvasElement);
  const search = await c.findByRole("textbox");
  await userEvent.clear(search);
  await userEvent.click(await c.findByText("Élodie Martin"));
  await c.findByText("One contact for both");
  return c;
};

export const Find: Story = {};

/** Their names differ, so one is chosen; every address is kept. */
export const Together: Story = {
  play: async ({ canvasElement }) => {
    const c = await pick(canvasElement);
    await expect(c.getAllByRole("radio")).toHaveLength(2);
    await expect(c.getByText("elodie.martin@home.example")).toBeInTheDocument();
  },
};

export const Merged: Story = {
  play: async ({ canvasElement, args }) => {
    const c = await pick(canvasElement);
    await userEvent.click(c.getByRole("button", { name: "Merge" }));
    await waitFor(() => expect(args.onDone).toHaveBeenCalled());
  },
};
