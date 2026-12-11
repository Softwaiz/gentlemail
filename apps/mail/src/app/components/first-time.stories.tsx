import type { Meta, StoryObj } from "@storybook/react-vite";
import { FirstTime } from "./first-time";

const meta = {
  title: "App/First time",
  component: FirstTime,
  args: {
    show: true,
    title: "You created your first list!",
    hint: "Product updates is ready. Two steps left before your first campaign goes out.",
    steps: [
      { title: "Create a list", hint: "" },
      { title: "Add the people who agreed to receive it", hint: "By hand, from a CSV file, or with the list's subscribe page." },
      { title: "Write a campaign and send it to them", hint: "In Campaigns." },
    ],
    next: { label: "Add your first subscriber" },
  },
} satisfies Meta<typeof FirstTime>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Reload to see the confetti again. */
export const FirstList: Story = {};
