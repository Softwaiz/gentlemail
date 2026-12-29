import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { BuilderPreview } from "./demo";

/** The email builder's interface (PRD 36, phase 2a) on the made-up newsletter. */
const meta = {
  title: "Campaigns/Builder",
  component: BuilderPreview,
  parameters: { layout: "fullscreen" },
  args: { name: "December newsletter", back: "/campaigns" },
} satisfies Meta<typeof BuilderPreview>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Computer: Story = {};
export const Light: Story = { globals: { theme: "light" } };
export const Phone: Story = { args: { initialDevice: "phone" }, globals: { viewport: { value: "mobile1" } } };

/** A block selected: the layers and the settings say which. */
export const BlockSelected: Story = { args: { initialSelected: "chair-button" } };

/** Layers shows the email's rows, their columns and blocks; picking one opens its settings. */
export const PickALayer: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole("radio", { name: "Layers" }));
    await userEvent.click(await c.findByRole("button", { name: /See the chair/ }));
    await expect(c.getByRole("button", { name: /See the chair/ })).toHaveAttribute("aria-pressed", "true");
    const heading = await c.findByRole("heading", { name: "Button" });
    await waitFor(() => expect(heading).toBeVisible());
  },
};

/** Adding a block puts it at the end, selects it, and Undo takes it away. */
export const AddAndUndo: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const undo = c.getByRole("button", { name: "Undo" });
    await expect(undo).toBeDisabled();
    await userEvent.click(c.getByRole("button", { name: "Space" }));
    await expect(await c.findByRole("heading", { name: "Space" })).toBeVisible();
    await expect(undo).toBeEnabled();
    await userEvent.click(undo);
    await expect(undo).toBeDisabled();
  },
};

/** The search narrows the blocks by name. */
export const FindABlock: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.type(c.getByRole("textbox", { name: "Find a block" }), "but");
    await expect(c.getByRole("button", { name: "Button" })).toBeVisible();
    await expect(c.queryByRole("button", { name: "Image" })).toBeNull();
  },
};

/** A row's settings: the ready layouts, the widths, and what happens on a phone. */
export const RowSelected: Story = { args: { initialSelected: "products" } };
export const HeadingSelected: Story = { args: { initialSelected: "intro" } };
export const ImageSelected: Story = { args: { initialSelected: "chair" } };

/** Going from three columns to two keeps every block: the third column's join the second. */
export const FewerColumns: Story = {
  args: { initialSelected: "products" },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole("radio", { name: "Layers" }));
    await userEvent.click(c.getByRole("radio", { name: "50% · 50%" }));
    await expect(c.getAllByRole("button", { name: /^Columns 1 · 1$/ })[0]).toBeVisible();
    await expect(c.getByRole("button", { name: /Stool €180/ })).toBeVisible();
  },
};

/** The edge between two columns moves by 5 % with the arrow keys. */
export const DragAnEdge: Story = {
  args: { initialSelected: "feature" },
  play: async ({ canvasElement }) => {
    const edge = within(canvasElement).getByRole("slider", { name: /Edge between columns 1 and 2/ });
    edge.focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(edge).toHaveAttribute("aria-valuetext", "55% · 45%");
  },
};

/** Cropped asks for a shape; an image without alt text is warned about. */
export const ImageCropAndAlt: Story = {
  args: { initialSelected: "chair" },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole("radio", { name: "Cropped" }));
    await expect(await c.findByRole("radiogroup", { name: "Shape" })).toBeVisible();
    await userEvent.clear(c.getByRole("textbox", { name: "Alt text" }));
    await expect(await c.findByText(/Describe it for people who can't see images/)).toBeVisible();
  },
};

/** Duplicate puts a copy under the block and selects it; Delete takes it away; Undo brings it back. */
export const DuplicateDeleteUndo: Story = {
  args: { initialSelected: "divider" },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole("radio", { name: "Layers" }));
    // The Blocks panel, which has a Divider too, has gone.
    await waitFor(() => expect(c.queryByRole("textbox", { name: "Find a block" })).toBeNull());
    // The same buttons sit on the selected block in the email and atop its settings.
    await userEvent.click(c.getAllByRole("button", { name: "Duplicate" })[0]);
    await expect(c.getAllByRole("button", { name: /^Divider$/ })).toHaveLength(2);
    await userEvent.click(c.getAllByRole("button", { name: "Delete" })[0]);
    await expect(c.getAllByRole("button", { name: /^Divider$/ })).toHaveLength(1);
    await userEvent.click(c.getByRole("button", { name: "Undo" }));
    await expect(c.getAllByRole("button", { name: /^Divider$/ })).toHaveLength(2);
  },
};

/** An empty email: the canvas says where to start. */
export const EmptyEmail: Story = { args: { empty: true } };

/** Clicking a block in the email selects it: its settings open on the right. */
export const SelectInTheEmail: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const frame = canvasElement.querySelector("iframe")!;
    await new Promise((r) => setTimeout(r, 300));
    const button = [...frame.contentDocument!.querySelectorAll("a")].find((a) => a.textContent === "See the chair")!;
    button.click();
    const heading = await c.findByRole("heading", { name: "Button" });
    await waitFor(() => expect(heading).toBeVisible());
  },
};

/** Preview: the email without the builder's marks, at a computer's width or a phone's. */
export const Preview: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getAllByRole("button", { name: "Preview" })[0]);
    const dialog = within(document.body).getByRole("dialog");
    await expect(within(dialog).getByText("December")).toBeVisible();
    await expect(within(dialog).getByRole("radio", { name: "Computer" })).toBeChecked();
    await userEvent.click(within(dialog).getByRole("radio", { name: "Phone" }));
    await expect(within(dialog).getByRole("radio", { name: "Phone" })).toBeChecked();
  },
};

/** Every other kind of block (phase 3) in the newsletter: a menu, a card, a quote, a video, a table, a code and the networks. */
export const Pieces: Story = { args: { pieces: true } };
export const CardSelected: Story = { args: { pieces: true, initialSelected: "card" } };
export const MenuSelected: Story = { args: { pieces: true, initialSelected: "menu" } };
export const SocialSelected: Story = { args: { pieces: true, initialSelected: "social" } };
export const TableSelected: Story = { args: { pieces: true, initialSelected: "hours" } };
export const QuoteSelected: Story = { args: { pieces: true, initialSelected: "quote" } };
export const VideoSelected: Story = { args: { pieces: true, initialSelected: "video" } };
export const CodeSelected: Story = { args: { pieces: true, initialSelected: "code" } };
/** Mistakes in its Liquid: counted in the top bar, outlined in the email; the count goes to the first, which says what's wrong. */
export const Mistakes: Story = {
  args: { mistakes: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole("button", { name: "2 mistakes" }));
    await expect(await c.findByRole("alert")).toHaveTextContent("“if” is opened but never closed (endif).");
  },
};
/** Before sending, with nothing selected: a picture without alt text is pointed out; its line selects it. */
export const BeforeSending: Story = {
  args: { mistakes: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const check = await c.findByRole("button", { name: /1 picture has no alt text/ });
    await userEvent.click(check);
    await expect(await c.findByRole("heading", { level: 2, name: "Image" })).toBeVisible();
  },
};
/** Themes, with nothing selected: one click dresses the whole email (here Night), and undo takes it back. */
export const PickATheme: Story = {
  args: { pieces: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const night = await c.findByRole("button", { name: "Night" });
    await userEvent.click(night);
    await expect(night).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(c.getByRole("button", { name: "Undo" }));
    await expect(c.getByRole("button", { name: "Night" })).toHaveAttribute("aria-pressed", "false");
  },
};
/** An event: what and where, when in its own time zone, and its look. The canvas shows the date as people will read it. */
export const EventSelected: Story = {
  args: { pieces: true, initialSelected: "event" },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole("heading", { name: "Event" })).toBeVisible();
    await expect(c.getByDisplayValue("Winter open house")).toBeVisible();
    await expect(c.getByDisplayValue("2027-01-15T18:00")).toBeVisible();
  },
};

/** Blocks saved from other campaigns are listed first; picking one drops it into the email and selects it. */
export const SavedBlocks: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole("heading", { name: "Saved" })).toBeVisible();
    await userEvent.click(c.getByRole("button", { name: /Opening hours/ }));
    await expect(await c.findByRole("heading", { name: "Table" })).toBeVisible();
    await expect(c.getByRole("button", { name: "Undo" })).toBeEnabled();
  },
};

/** A selected block can be kept, under a name, for any campaign: it joins Saved. */
export const SaveABlock: Story = {
  args: { initialSelected: "chair-button" },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(c.getAllByRole("button", { name: "Save this block" })[0]);
    const name = await body.findByRole("textbox", { name: "Name" });
    await userEvent.type(name, "Chair button");
    await userEvent.click(body.getByRole("button", { name: "Save" }));
    await expect(await c.findByRole("button", { name: /Chair button/ })).toBeVisible();
  },
};

/* ---------- Logic as blocks (PRD 37, amended) ---------- */

const frame = (el: HTMLElement) => el.querySelector("iframe")!.contentDocument!;

/** An If on the plan: its branches in the panel, each with its condition; Else if added before the Else, undo takes it back. */
export const LogicIf: Story = {
  args: { logic: true, initialSelected: "plan" },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole("heading", { level: 2, name: "If" })).toBeVisible();
    await expect(c.getByRole("button", { name: "If plan is pro" })).toHaveAttribute("aria-pressed", "true");
    await expect(c.getByRole("button", { name: "Else if plan is team" })).toBeVisible();
    await userEvent.click(c.getAllByRole("button", { name: "Else if" })[0]);
    await expect(await c.findByRole("button", { name: "Else if …" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(c.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(c.queryByRole("button", { name: "Else if …" })).toBeNull());
  },
};

/** Seen as each person: Anna (Pro) gets the Pro branch and her favourites; Bruno (Team) his, and the empty list's words. */
export const LogicSeenAs: Story = {
  args: { logic: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await expect(await c.findByRole("combobox", { name: "See it as" })).toHaveTextContent("Anna");
    await waitFor(() => expect(frame(canvasElement).body).toHaveTextContent("Thank you for being Pro."));
    await expect(frame(canvasElement).body).toHaveTextContent("1. The oak chair");
    await userEvent.click(c.getByRole("combobox", { name: "See it as" }));
    await userEvent.click(await body.findByRole("option", { name: /Bruno/ }));
    await waitFor(() => expect(frame(canvasElement).body).toHaveTextContent("Your team gets free delivery"));
    await expect(frame(canvasElement).body).toHaveTextContent("Pick a few favourites");
  },
};

/** Test values: typed in a form made from what the email reads; the email follows as you type. */
export const TestValuesForm: Story = {
  args: { logic: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await c.findByRole("button", { name: "Test values" }));
    const plan = await body.findByRole("textbox", { name: /^Plan/ });
    await userEvent.clear(plan);
    await userEvent.type(plan, "team");
    await waitFor(() => expect(frame(canvasElement).body).toHaveTextContent("Your team gets free delivery"));
    await expect(c.getByRole("combobox", { name: "See it as" })).toHaveTextContent("Test values");
  },
};

/** A list in the test values: a new item slides in and the Repeat shows it. */
export const TestValuesList: Story = {
  args: { logic: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await c.findByRole("button", { name: "Test values" }));
    await userEvent.click(await body.findByRole("button", { name: "Item" }));
    const names = await body.findAllByRole("textbox", { name: /^name/ });
    await userEvent.type(names[names.length - 1], "The walnut desk");
    await waitFor(() => expect(frame(canvasElement).body).toHaveTextContent("3. The walnut desk"));
  },
};

/** The same values as JSON: a mistake is said in place and the email keeps the last good values. */
export const TestValuesJson: Story = {
  args: { logic: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await c.findByRole("button", { name: "Test values" }));
    await userEvent.click(await body.findByRole("radio", { name: "JSON" }));
    const json = await body.findByRole("textbox", { name: "Test values as JSON" });
    await userEvent.clear(json);
    await userEvent.type(json, '{{"plan": ');
    await expect(await body.findByRole("alert")).toHaveTextContent("This isn't JSON yet");
    await expect(frame(canvasElement).body).toHaveTextContent("Thank you for being Pro.");
    await userEvent.type(json, '"team"}');
    await waitFor(() => expect(frame(canvasElement).body).toHaveTextContent("Your team gets free delivery"));
    await expect(body.queryByRole("alert")).toBeNull();
  },
};

/** Kept sets are in "See it as": picking one shows the email with its values. */
export const TestValuesSets: Story = {
  args: { logic: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await c.findByRole("combobox", { name: "See it as" }));
    await userEvent.click(await body.findByRole("option", { name: "Team in Paris" }));
    await waitFor(() => expect(c.getByRole("combobox", { name: "See it as" })).toHaveTextContent("Team in Paris"));
    await waitFor(() => expect(frame(canvasElement).body).toHaveTextContent("Hello Dana"));
    await expect(frame(canvasElement).body).toHaveTextContent("Your team gets free delivery");
  },
};

/** A Repeat: the list it goes through, the item's name, and its two branches. */
export const LogicRepeat: Story = {
  args: { logic: true, initialSelected: "favs" },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole("heading", { level: 2, name: "Repeat" })).toBeVisible();
    await expect(c.getByDisplayValue("favourites")).toBeVisible();
    await expect(c.getByRole("button", { name: "Each piece" })).toBeVisible();
    await expect(c.getByRole("button", { name: "If the list is empty" })).toBeVisible();
  },
};

/** Show if on a single block: its condition in its settings, and a way back to everyone. */
export const ShowIf: Story = {
  args: { logic: true, initialSelected: "paris" },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole("heading", { name: "Show if" })).toBeVisible();
    await expect(c.getByDisplayValue("Paris")).toBeVisible();
    await userEvent.click(c.getByRole("button", { name: "Show it to everyone" }));
    await expect(await c.findByRole("button", { name: "Condition" })).toBeVisible();
  },
};

/** A rule's comparison opens on screen, even at the bottom of the panel, and what's picked is kept. */
export const ShowIfComparison: Story = {
  args: { logic: true, initialSelected: "paris" },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const comparison = await c.findByRole("combobox", { name: "Comparison" });
    comparison.scrollIntoView({ block: "end" });
    await userEvent.click(comparison);
    const list = await body.findByRole("listbox");
    await waitFor(() => {
      const r = list.getBoundingClientRect();
      const win = canvasElement.ownerDocument.defaultView!;
      expect(r.top >= 0 && r.bottom <= win.innerHeight && r.height > 0).toBe(true);
    });
    await userEvent.click(body.getByRole("option", { name: "contains" }));
    await waitFor(() => expect(c.getByRole("combobox", { name: "Comparison" })).toHaveTextContent("contains"));
  },
};

/** An unfinished Switch case is a mistake: counted beside Saved, said in its settings. */
export const LogicMistake: Story = {
  args: { logic: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole("button", { name: "1 mistake" }));
    await expect(await c.findByRole("alert")).toHaveTextContent("A condition isn't finished");
  },
};

/* ---------- Undo, saving, languages ---------- */

/** Types into the text selected in the email, a letter at a time, as a keyboard would. */
async function typeInEmail(el: HTMLElement, block: string, words: string) {
  const d = frame(el);
  const target = () => d.querySelector(`[data-block="${block}"] td`) as HTMLElement;
  // The first click selects it, the second starts typing.
  target().click();
  await waitFor(() => expect(within(el).getByTitle("Drag to move")).toBeVisible());
  target().click();
  await waitFor(() => expect(d.querySelector("[contenteditable=true]")).not.toBeNull());
  for (const letter of words) d.execCommand("insertText", false, letter);
}

/** Words typed in the email without a pause are one step: one Undo takes them all back, Redo brings them all again. */
export const TypingIsOneStep: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await waitFor(() => expect(frame(canvasElement).querySelector('[data-block="chair-text"]')).not.toBeNull());
    await typeInEmail(canvasElement, "chair-text", "Waxed");
    const email = () => frame(canvasElement).body;
    await waitFor(() => expect(email()).toHaveTextContent("Waxed"));
    await userEvent.click(c.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(email()).not.toHaveTextContent("Wax"));
    await expect(c.getByRole("button", { name: "Undo" })).toBeDisabled();
    await userEvent.click(c.getByRole("button", { name: "Redo" }));
    await waitFor(() => expect(email()).toHaveTextContent("Waxed"));
  },
};

/** Words written in French stay in French: the English email keeps its own, and what isn't words is shared. */
export const WordsPerLanguage: Story = {
  args: { languages: ["en", "fr"], initialSelected: "chair-button" },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const email = () => frame(canvasElement).body;
    await userEvent.click(c.getAllByRole("radio", { name: "FR" })[0]);
    const label = await c.findByDisplayValue("See the chair");
    await userEvent.clear(label);
    await userEvent.type(label, "Voir la chaise");
    await waitFor(() => expect(email()).toHaveTextContent("Voir la chaise"));
    await userEvent.click(c.getAllByRole("radio", { name: "EN" })[0]);
    await waitFor(() => expect(email()).toHaveTextContent("See the chair"));
    await expect(email()).not.toHaveTextContent("Voir la chaise");
  },
};

/** The panel fading out after another block is picked still shows the block it was about, never the new one twice. */
export const PanelsSwap: Story = {
  args: { initialSelected: "chair-button" },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole("radio", { name: "Layers" }));
    const divider = await c.findByRole("button", { name: /^Divider/ });
    divider.click();
    await c.findByRole("heading", { level: 2, name: "Divider" });
    await expect(c.getAllByRole("heading", { level: 2, name: "Divider" })).toHaveLength(1);
    await waitFor(() => expect(c.queryByRole("heading", { level: 2, name: "Button" })).toBeNull());
  },
};

/** A change is saved a moment later, without a click: the top bar says so. */
export const SavedAfterAChange: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole("status")).toHaveTextContent("Saved");
    await userEvent.click(c.getByRole("button", { name: "Space" }));
    await waitFor(() => expect(c.getByRole("status")).toHaveTextContent("Not saved yet"));
    await waitFor(() => expect(c.getByRole("status")).toHaveTextContent(/^Saved$/), { timeout: 4000 });
  },
};

/* ---------- A table edited in the email ---------- */

const cellIn = (el: HTMLElement, row: number, col: number) => frame(el).querySelector(`[data-block="hours"] [data-cell="${row}:${col}"]`) as HTMLElement | null;
/** A row's words as drawn; an empty cell shows its placeholder. */
const rowOf = (el: HTMLElement, row: number) => [...frame(el).querySelectorAll(`[data-block="hours"] [data-cell^="${row}:"]`)].map((td) => td.textContent);
const rowsOf = (el: HTMLElement) => frame(el).querySelectorAll('[data-block="hours"] tr').length;
const typingIn = (el: HTMLElement) => frame(el).querySelector("[data-cell-edit]") as HTMLElement | null;
/** Clicks a cell of the selected table: it's typed into. */
async function openCell(el: HTMLElement, row: number, col: number) {
  await waitFor(() => expect(cellIn(el, row, col)).not.toBeNull());
  cellIn(el, row, col)!.click();
  await waitFor(() => expect(cellIn(el, row, col)?.querySelector("[data-cell-edit]")).not.toBeNull());
}
const press = (el: HTMLElement, key: string, more: KeyboardEventInit = {}) => typingIn(el)!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }));
const tableArgs = { pieces: true, initialSelected: "hours" };

/** A selected table's cell is typed into where it is; Tab goes to the next, Escape stops. The panel says how. */
export const TableTyping: Story = {
  args: tableArgs,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await waitFor(() => expect(c.getByText(/Click a cell in the email to type in it/)).toBeVisible());
    await openCell(canvasElement, 1, 0);
    frame(canvasElement).execCommand("insertText", false, " morning");
    press(canvasElement, "Tab");
    await waitFor(() => expect(cellIn(canvasElement, 1, 1)?.querySelector("[data-cell-edit]")).not.toBeNull());
    press(canvasElement, "Escape");
    await waitFor(() => expect(typingIn(canvasElement)).toBeNull());
    await waitFor(() => expect(rowOf(canvasElement, 1)).toEqual(["Saturday morning", "10:00", "18:00"]));
  },
};

/** Row below and Row above add an empty row next to the cell, and the caret goes into it. */
export const TableAddRow: Story = {
  args: tableArgs,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await openCell(canvasElement, 1, 0);
    await userEvent.click(await c.findByRole("button", { name: "Row below" }));
    await waitFor(() => expect(rowsOf(canvasElement)).toBe(4));
    await waitFor(() => expect(cellIn(canvasElement, 2, 0)?.querySelector("[data-cell-edit]")).not.toBeNull());
    await expect(rowOf(canvasElement, 3)[0]).toBe("Sunday");
    await userEvent.click(c.getByRole("button", { name: "Row above" }));
    await waitFor(() => expect(rowsOf(canvasElement)).toBe(5));
    await expect(rowOf(canvasElement, 1)[0]).toBe("Saturday");
  },
};

/** Column after adds an empty column next to the cell, in every row. */
export const TableAddColumn: Story = {
  args: tableArgs,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await openCell(canvasElement, 1, 0);
    await userEvent.click(await c.findByRole("button", { name: "Column after" }));
    await waitFor(() => expect(rowOf(canvasElement, 0)).toEqual(["Day", "Type here", "Opens", "Closes"]));
    await waitFor(() => expect(cellIn(canvasElement, 1, 1)?.querySelector("[data-cell-edit]")).not.toBeNull());
  },
};

/** Remove row and Remove column take the cell's row or column away. */
export const TableRemove: Story = {
  args: tableArgs,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await openCell(canvasElement, 1, 1);
    await userEvent.click(await c.findByRole("button", { name: "Remove row" }));
    await waitFor(() => expect(rowsOf(canvasElement)).toBe(2));
    await expect(rowOf(canvasElement, 1)).toEqual(["Sunday", "11:00", "16:00"]);
    await userEvent.click(await c.findByRole("button", { name: "Remove column" }));
    await waitFor(() => expect(rowOf(canvasElement, 0)).toEqual(["Day", "Closes"]));
  },
};

/** A row moves with its grip (here from the keyboard); the header row stays first and has no grip. */
export const TableMoveRow: Story = {
  args: tableArgs,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await openCell(canvasElement, 2, 0);
    const grip = await c.findByRole("button", { name: "Move row" });
    grip.focus();
    await userEvent.keyboard("{ArrowUp}");
    await waitFor(() => expect(rowOf(canvasElement, 1)[0]).toBe("Sunday"));
    await expect(rowOf(canvasElement, 2)[0]).toBe("Saturday");
    await openCell(canvasElement, 0, 0);
    await waitFor(() => expect(c.queryByRole("button", { name: "Move row" })).toBeNull());
  },
};

/** Alt and an arrow move the cell's column. */
export const TableMoveColumn: Story = {
  args: tableArgs,
  play: async ({ canvasElement }) => {
    await openCell(canvasElement, 1, 0);
    press(canvasElement, "ArrowRight", { altKey: true });
    await waitFor(() => expect(rowOf(canvasElement, 0)[1]).toBe("Day"));
    await expect(rowOf(canvasElement, 0)[0]).toBe("Opens");
    await waitFor(() => expect(cellIn(canvasElement, 1, 1)?.querySelector("[data-cell-edit]")).not.toBeNull());
  },
};

/** At six columns, Column after says why it can't. */
export const TableLimits: Story = {
  args: tableArgs,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await openCell(canvasElement, 1, 0);
    for (let i = 0; i < 3; i++) await userEvent.click(await c.findByRole("button", { name: "Column after" }));
    await waitFor(() => expect(rowOf(canvasElement, 0)).toHaveLength(6));
    const full = await c.findByRole("button", { name: "Column after: 6 columns at most" });
    await expect(full).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(full);
    await expect(rowOf(canvasElement, 0)).toHaveLength(6);
  },
};

/** In French, cells are typed in French and the table's shape can't change: no bar, no grips. */
export const TableOtherLanguage: Story = {
  args: { ...tableArgs, languages: ["en", "fr"] },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getAllByRole("radio", { name: "FR" })[0]);
    await openCell(canvasElement, 1, 0);
    await expect(c.queryByRole("toolbar", { name: "Rows and columns" })).toBeNull();
    await expect(c.queryByRole("button", { name: "Move row" })).toBeNull();
    const d = frame(canvasElement);
    d.getSelection()?.selectAllChildren(typingIn(canvasElement)!);
    d.execCommand("insertText", false, "Samedi");
    press(canvasElement, "Escape");
    await waitFor(() => expect(rowOf(canvasElement, 1)[0]).toBe("Samedi"));
    await userEvent.click(c.getAllByRole("radio", { name: "EN" })[0]);
    await waitFor(() => expect(rowOf(canvasElement, 1)[0]).toBe("Saturday"));
  },
};
