import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within, waitFor } from "storybook/test";
import { AuthorizeView } from "./views";

const meta = {
  title: "Pages/Assistant consent", component: AuthorizeView,
  args: {
    clientName: "Example assistant", userEmail: "operator@example.test", targets: { domains: [], mailboxes: [] }, allowAll: false,
    lists: [{ id: "l1", name: "Product updates" }], params: [["client_id", "example-client"]],
    dest: { where: "assistant.example.test", note: "A website.", site: true },
  },
} satisfies Meta<typeof AuthorizeView>;
export default meta;
type Story = StoryObj<typeof meta>;
export const ListsOnly: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText("All lists")).toBeVisible());
    await expect(canvas.queryByText("All mailboxes")).toBeNull();
    await expect(canvas.getByRole("button", { name: "Allow" })).toBeEnabled();
  },
};
export const MailAndLists: Story = { args: { allowAll: true, targets: { domains: [], mailboxes: [{ id: "m1", address: "hello@example.test" }] } } };
export const NoListRight: Story = { args: { lists: null, targets: { domains: [], mailboxes: [{ id: "m1", address: "hello@example.test" }] } } };
export const NoAccess: Story = {
  args: { lists: null },
  play: async ({ canvasElement }) => { await expect(within(canvasElement).getByRole("button", { name: "Allow" })).toBeDisabled(); },
};
