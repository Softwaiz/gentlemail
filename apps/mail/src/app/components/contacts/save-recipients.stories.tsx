import type { Meta, StoryObj } from "@storybook/react-vite";
import { toast } from "sonner";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { Button } from "../ui/button";
import { SaveRecipients, offerToSave } from "./save-recipients";

const meta = { title: "App/Save recipients", component: SaveRecipients } satisfies Meta<typeof SaveRecipients>;
export default meta;
type Story = StoryObj<typeof meta>;

const people = [
  { name: "Anna Lopez", address: "anna@acme.example" },
  { name: "", address: "events@venue.example" },
];
const Sent = ({ who }: { who: typeof people }) => (
  <div className="p-6">
    <Button onClick={() => toast.success("Message sent.", offerToSave({ mailboxId: "hello", people: who }))}>Send</Button>
    <SaveRecipients />
  </div>
);

/** Everyone written to is ticked; only the button saves them. */
export const TwoPeople: Story = {
  render: () => <Sent who={people} />,
  play: async ({ canvasElement, step }) => {
    const body = within(document.body);
    await step("the message says who isn't saved", async () => {
      await userEvent.click(within(canvasElement).getByRole("button", { name: "Send" }));
      await userEvent.click(await body.findByRole("button", { name: "Add 2 people to contacts" }));
    });
    await step("both are ticked", async () => {
      await expect(await body.findByRole("button", { name: "Add 2 contacts" })).toBeVisible();
    });
    await step("and it stays open once the message is gone", async () => {
      await waitFor(() => expect(body.queryByText("Message sent.")).toBeNull(), { timeout: 3000 });
      await expect(body.getByRole("button", { name: "Add 2 contacts" })).toBeVisible();
    });
  },
};

export const OnePerson: Story = { render: () => <Sent who={people.slice(0, 1)} /> };
