import type { Meta, StoryObj } from "@storybook/react-vite";
import { Plus } from "lucide-react";
import { expect, within } from "storybook/test";
import { Button } from "./ui/button";
import { Section } from "./section";

const meta = {
  title: "Components/Section",
  component: Section,
  args: {
    title: "API keys",
    description: "Give each key Read, Organize and/or Send on all mailboxes, whole domains or the mailboxes you pick.",
    action: (
      <Button>
        <Plus /> New key
      </Button>
    ),
    children: <p className="text-sm text-muted-foreground">The table goes here.</p>,
  },
} satisfies Meta<typeof Section>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Wide: title and description on the left, the button on the right, on the same line. */
export const ButtonOnTheRight: Story = {
  decorators: [(Story) => <div className="w-[900px] p-6"><Story /></div>],
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const button = c.getByRole("button", { name: /New key/ }).getBoundingClientRect();
    const title = c.getByRole("heading", { name: "API keys" }).getBoundingClientRect();
    await expect(button.left).toBeGreaterThan(title.right);
    await expect(Math.abs(button.top - title.top)).toBeLessThan(12);
  },
};

/** Phone: the button goes under the description and fills the width. */
export const Phone: Story = {
  globals: { viewport: { value: "mobile1" } },
  decorators: [(Story) => <div className="w-[360px]"><Story /></div>],
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const button = c.getByRole("button", { name: /New key/ }).getBoundingClientRect();
    const text = c.getByText(/Give each key/).getBoundingClientRect();
    await expect(button.top).toBeGreaterThan(text.bottom);
    await expect(button.width).toBeGreaterThan(300);
  },
};
