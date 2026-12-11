import type { Meta, StoryObj } from "@storybook/react-vite";
import { RowCard } from "./row-card";

const meta = {
  title: "Foundations/Row card",
  component: RowCard,
  args: { children: <span className="py-4">Contract renewal for 2027</span> },
  decorators: [(Story) => <div className="@container bg-frame p-6"><Story /></div>],
} satisfies Meta<typeof RowCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Selected: Story = { args: { picked: true } };
export const Open: Story = { args: { active: true } };
