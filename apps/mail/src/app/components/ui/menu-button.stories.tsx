import type { Meta, StoryObj } from "@storybook/react-vite";
import { Initials } from "./initials";
import { MenuButton } from "./menu-button";

const meta = {
  title: "Foundations/Menu button",
  component: MenuButton,
  parameters: { layout: "centered" },
  args: {
    className: "w-58",
    children: (
      <>
        <Initials letters="RR" tone="me" className="size-8" />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">Rita Reviewer</span>
      </>
    ),
  },
  decorators: [(Story) => <div className="bg-frame p-6"><Story /></div>],
} satisfies Meta<typeof MenuButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
