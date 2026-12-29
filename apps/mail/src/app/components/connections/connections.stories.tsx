import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor, within } from "storybook/test";
import { Connections } from ".";

const connection = { id: "c1", name: "Example assistant", prefix: "oauth", key_hash: "made-up", mailbox_id: null, scopes: "", created_by: "u1", created_at: 1796205600000, last_used_at: null, revoked_at: null, user_id: "u1", client_id: "client1", user_email: "operator@example.test" };
const meta = {
  title: "Security/Connected assistants", component: Connections,
  args: { connections: [connection], grants: [], names: new Map(), mcpUrl: "https://mail.example.test/mcp", lists: new Map([["l1", "Product updates"]]), listGrants: [{ key_id: "c1", list_id: "l1", can_read: 1, can_write: 1 }] },
} satisfies Meta<typeof Connections>;
export default meta;
type Story = StoryObj<typeof meta>;
export const ListsOnly: Story = { play: async ({ canvasElement }) => { await waitFor(() => expect(within(canvasElement).getByText("Product updates")).toBeVisible()); } };
export const MailAndLists: Story = { args: { grants: [{ key_id: "c1", target_type: "all", target_id: "", can_read: 1, can_organize: 0, can_send: 0, can_contacts_read: 0, can_contacts_write: 0 }], showOwner: true } };
export const ListsRightRemoved: Story = { args: { listGrants: [] }, play: async ({ canvasElement }) => { const canvas = within(canvasElement); await waitFor(() => expect(canvas.getByText("No access")).toBeVisible()); await expect(canvas.queryByText("Product updates")).toBeNull(); } };
export const NoConnections: Story = { args: { connections: [], listGrants: [] } };
