import type { Meta, StoryObj } from "@storybook/react-vite";
import { CodeInput } from "./code-input";

const meta = { title: "Foundations/Code input", component: CodeInput, parameters: { layout: "centered" }, args: { "aria-label": "Code" } } satisfies Meta<typeof CodeInput>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {};
export const Wrong: Story = { args: { defaultValue: "123456", "aria-invalid": true } };
