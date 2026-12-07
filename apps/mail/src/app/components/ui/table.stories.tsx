import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./table";

const rows = [
  ["Ada Lovelace", "ada@alpha.test", "Admin", "12", "2026-11-02"],
  ["Grace Hopper", "grace@alpha.test", "Member", "3", "2026-11-14"],
  ["Alan Turing", "alan@beta.test", "Member", "0", "2026-12-01"],
];

/** A wide table in a narrow card, so it scrolls sideways and the pinned column shows. */
const meta = {
  title: "Foundations/Table",
  component: Table,
  render: (args) => (
    <div className="m-4 max-w-sm overflow-hidden rounded-lg border bg-card">
      <Table {...args}>
        <TableHeader>
          <TableRow>
            {["Name", "Login email", "Role", "Mailboxes", "Added"].map((h) => (
              <TableHead key={h}>{h}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r[0]}>
              {r.map((c) => (
                <TableCell key={c}>{c}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  ),
} satisfies Meta<typeof Table>;
export default meta;
type Story = StoryObj<typeof meta>;

export const NoPin: Story = {
  play: async ({ canvas }) => {
    await expect(getComputedStyle(canvas.getByText("Ada Lovelace")).position).toBe("static");
  },
};
export const PinFirst: Story = {
  args: { pin: 1 },
  play: async ({ canvas }) => {
    await expect(getComputedStyle(canvas.getByText("Ada Lovelace")).position).toBe("sticky");
    await expect(getComputedStyle(canvas.getByText("ada@alpha.test")).position).toBe("static");
  },
};
export const PinSecond: Story = {
  args: { pin: 2 },
  play: async ({ canvas }) => {
    await expect(getComputedStyle(canvas.getByText("ada@alpha.test")).position).toBe("sticky");
    await expect(getComputedStyle(canvas.getByText("Ada Lovelace")).position).toBe("static");
  },
};
