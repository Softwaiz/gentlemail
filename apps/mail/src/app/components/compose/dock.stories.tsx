import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { ComposeDock, ComposeFab, type DockPanel, NewMessageLink, setDockForStory } from "./dock";

/*
 * Messages being written, docked at the bottom right over the page. Each story starts from its own
 * panels; the made-up messages come from the fake openComposer.
 */

const panel = (key: string, extra: Partial<DockPanel> = {}): DockPanel => ({ key, mailboxId: "hello", open: {}, draftId: null, minimized: false, ...extra });

function Page({ panels }: { panels: DockPanel[] }) {
  setDockForStory("u1", panels);
  return (
    <div className="min-h-screen p-8">
      <NewMessageLink mailboxId="hello" className="inline-flex h-10 items-center rounded-md bg-lime px-4 font-semibold text-lime-ink">
        New message
      </NewMessageLink>
      <p className="mt-6 max-w-md text-sm text-muted-foreground">The page behind the panels: the inbox, a conversation, anything. It stays as it is while you write.</p>
      <ComposeDock userId="u1" />
    </div>
  );
}

const meta = {
  title: "App/Compose dock",
  component: Page,
  args: { panels: [] },
  globals: { viewport: { value: "desktop" } },
} satisfies Meta<typeof Page>;

export default meta;
type Story = StoryObj<typeof meta>;

const panels = (el: HTMLElement) => [...el.ownerDocument.querySelectorAll<HTMLElement>('[aria-label="Messages being written"] > section')];

/** New message opens a panel at the bottom right; the page stays. */
export const Opens: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("link", { name: "New message" }));
    await waitFor(() => expect(panels(canvasElement)).toHaveLength(1));
    await waitFor(() => expect(canvas.getByRole("dialog", { name: "New message" })).toBeVisible());
  },
};

/** A draft being written, open. Its header: minimise, full screen, close (kept in Drafts). */
export const OneOpen: Story = {
  args: { panels: [panel("a", { open: { draftId: "d1" }, draftId: "d1" })] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const dialog = await canvas.findByRole("dialog", { name: "Quarterly report" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Collapse" })).toBeVisible());
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Full screen" })).toBeVisible());
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Close (kept in Drafts)" })).toBeVisible());
  },
};

/** Minimised: a bar with its subject. Clicking the bar opens it again. */
export const Minimised: Story = {
  args: { panels: [panel("a", { open: { draftId: "d1" }, draftId: "d1", minimized: true })] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const dialog = await canvas.findByRole("dialog", { name: "Quarterly report" });
    await expect(dialog).toHaveAttribute("data-minimized", "true");
    await userEvent.click(within(dialog).getByRole("button", { name: "Open" }));
    await waitFor(() => expect(dialog).not.toHaveAttribute("data-minimized"));
  },
};

/** Two open side by side: at most two, never over the sidebar. */
export const TwoOpen: Story = {
  args: { panels: [panel("b", { open: { reply: "m1" } }), panel("c")] },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(panels(canvasElement).filter((p) => !p.dataset.minimized)).toHaveLength(2));
  },
};

/**
 * Opening one more makes room: the new one opens, the oldest open one minimises, and on a laptop
 * screen the oldest bars close (they're kept in Drafts) so nothing covers the sidebar.
 */
export const MakesRoom: Story = {
  args: { panels: [panel("a", { open: { draftId: "d1" }, draftId: "d1", minimized: true }), panel("b", { open: { reply: "m1" } }), panel("c")] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("link", { name: "New message" }));
    await waitFor(() => {
      const all = panels(canvasElement);
      expect(all.at(-1)!.dataset.minimized).toBeUndefined();
      const left = Math.min(...all.map((p) => p.getBoundingClientRect().left));
      expect(left).toBeGreaterThanOrEqual(256);
    });
  },
};

/** On a phone: a sheet over the whole screen. */
export const PhoneSheet: Story = {
  args: { panels: [panel("a", { open: { reply: "m1" } })] },
  globals: { viewport: { value: "phone" } },
};

/** On a phone, minimised: a bar along the bottom. Starting another asks first. */
export const PhoneMinimised: Story = {
  args: { panels: [panel("a", { open: { draftId: "d1" }, draftId: "d1", minimized: true })] },
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("dialog", { name: "Quarterly report" });
    await userEvent.click(canvas.getByRole("link", { name: "New message" }));
    await waitFor(() => expect(within(canvasElement.ownerDocument.body).getByRole("alertdialog", { name: "Start another message?" })).toBeVisible());
  },
};

/** On a phone, New message floats at the bottom right, in reach of a thumb; it opens the sheet. */
export const PhoneButton: Story = {
  globals: { viewport: { value: "phone" } },
  render: (args) => (
    <>
      <Page {...args} />
      <ComposeFab mailboxId="hello" />
    </>
  ),
  play: async ({ canvasElement }) => {
    const doc = within(canvasElement.ownerDocument.body);
    const fab = doc.getAllByRole("link", { name: "New message" }).find((a) => a.classList.contains("fixed"))!;
    await waitFor(() => expect(fab).toBeVisible());
    await userEvent.click(fab);
    await waitFor(() => expect(panels(canvasElement)).toHaveLength(1));
  },
};

/** With a message collapsed to its bar, the button sits just above it. */
export const PhoneButtonAboveBar: Story = {
  args: { panels: [panel("a", { open: { draftId: "d1" }, draftId: "d1", minimized: true })] },
  globals: { viewport: { value: "phone" } },
  render: (args) => (
    <>
      <Page {...args} />
      <ComposeFab mailboxId="hello" />
    </>
  ),
  play: async ({ canvasElement }) => {
    const doc = canvasElement.ownerDocument;
    await within(doc.body).findByRole("dialog", { name: "Quarterly report" });
    await waitFor(() => {
      const fab = doc.querySelector<HTMLElement>('a.fixed[aria-label="New message"]')!;
      const bar = panels(canvasElement)[0];
      expect(fab.getBoundingClientRect().bottom).toBeLessThanOrEqual(bar.getBoundingClientRect().top);
    });
  },
};
