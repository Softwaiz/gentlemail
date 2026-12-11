import type { Meta, StoryObj } from "@storybook/react-vite";
import { NameInput } from "./name-input";

const meta = {
  title: "Foundations/Name input",
  component: NameInput,
  parameters: { layout: "centered" },
  args: { "aria-label": "Name", placeholder: "Product updates" },
} satisfies Meta<typeof NameInput>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Type spaces before, after or twice in a row: they go. */
export const Default: Story = {};
