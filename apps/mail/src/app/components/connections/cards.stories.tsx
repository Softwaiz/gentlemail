import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within, waitFor } from "storybook/test";
import { ConnectionCards } from ".";

const connection = { id: "c1", name: "Example assistant", prefix: "oauth", key_hash: "made-up", mailbox_id: null, scopes: "", created_by: "u1", created_at: 1796205600000, last_used_at: 1796292000000, revoked_at: null, user_id: "u1", client_id: "client1", user_email: "operator@example.test" };
const meta = {
  title: "API & webhooks/Connected assistants (cards)", component: ConnectionCards,
  args: {
    connections: [connection, { ...connection, id: "c2", name: "Second assistant", last_used_at: null }],
    grants: [{ key_id: "c1", target_type: "all", target_id: "", can_read: 1, can_organize: 0, can_send: 0, can_contacts_read: 0, can_contacts_write: 0 }],
    names: new Map(),
    mcpUrl: "https://mail.example.test/mcp",
    lists: new Map([["l1", "Product updates"]]),
    listGrants: [{ key_id: "c2", list_id: "l1", can_read: 1, can_write: 1 }],
  },
} satisfies Meta<typeof ConnectionCards>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Cards: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText("Example assistant")).toBeVisible());
    await waitFor(() => expect(canvas.getByText("Second assistant")).toBeVisible());
    await waitFor(() => expect(canvas.getByText("https://mail.example.test/mcp")).toBeVisible());
    await waitFor(() => expect(canvas.getByRole("button", { name: /copy/i })).toBeVisible());
  },
};
export const Phone: Story = { globals: { viewport: { value: "mobile1" } } };
export const NoConnections: Story = { args: { connections: [], listGrants: [] } };
