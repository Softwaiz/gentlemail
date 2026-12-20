import type { Meta, StoryObj } from "@storybook/react-vite";
import { Braces } from "lucide-react";
import { useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { Button } from "../ui/button";
import { VariablePicker } from "./variable-picker";

/* The campaign editor's variable picker: which variable, then what people without it get. */

function Picker({ fields }: { fields: { key: string; label: string }[] }) {
  const [open, setOpen] = useState(true);
  const [last, setLast] = useState("");
  return (
    <div className="grid gap-3">
      <VariablePicker
        open={open}
        onOpenChange={setOpen}
        fields={fields}
        onInsert={setLast}
        trigger={
          <Button variant="ghost" size="sm" className="gap-1.5 rounded-full text-xs">
            <Braces className="size-3.5" /> Variable
          </Button>
        }
      />
      <code data-testid="inserted" className="font-mono text-xs text-muted-foreground">{last}</code>
    </div>
  );
}

const meta = {
  title: "Campaigns/Variable picker",
  component: Picker,
  parameters: { layout: "centered" },
  args: { fields: [] },
} satisfies Meta<typeof Picker>;
export default meta;
type Story = StoryObj<typeof meta>;

/** First name, last name and email. Typing filters; Enter picks; the default goes in quotes. */
export const BuiltIn: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.type(await page.findByPlaceholderText("Find a variable"), "fir{Enter}");
    await userEvent.type(await page.findByPlaceholderText("Optional, such as “there”"), "there{Enter}");
    await waitFor(() => expect(within(canvasElement).getByTestId("inserted")).toHaveTextContent('{{first_name | "there"}}'));
  },
};

/** With the chosen lists' own fields under them. */
export const WithListFields: Story = {
  args: { fields: [{ key: "company", label: "Company" }, { key: "plan", label: "Plan" }] },
};
