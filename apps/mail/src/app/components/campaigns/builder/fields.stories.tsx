import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { ColourField } from "./fields";

/*
 * The builder's colour field on its own: its swatch and code, and the picker it opens. Its code is typed one key at a
 * time, as a person would, to check the picker waits for a whole code.
 */

function Demo({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  return (
    <div className="grid w-72 gap-3 p-8">
      <ColourField label="Button colour" value={value} onChange={setValue} swatches={["#080b10"]} />
      <output data-testid="value">{value}</output>
    </div>
  );
}

const meta = {
  title: "Campaigns/Builder/Colour field",
  component: Demo,
  args: { initial: "#1a56db" },
} satisfies Meta<typeof Demo>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Opens the picker and empties its code field. */
async function openCode(canvasElement: HTMLElement) {
  await userEvent.click(within(canvasElement).getByRole("button", { name: /Button colour/ }));
  const code = (await within(canvasElement.ownerDocument.body).findByRole("textbox", { name: "Colour code" })) as HTMLInputElement;
  code.focus();
  code.select();
  canvasElement.ownerDocument.execCommand("delete");
  return code;
}

/** Types into the focused field one character at a time, as the browser does for a key (user-event's typing doesn't reach React here). */
function typeKeys(doc: Document, text: string) {
  for (const ch of text) doc.execCommand("insertText", false, ch);
}

/** A code typed key by key stays as typed, and the colour changes once it's whole. */
export const TypingACode: Story = {
  play: async ({ canvasElement }) => {
    const value = within(canvasElement).getByTestId("value");
    const code = await openCode(canvasElement);
    typeKeys(canvasElement.ownerDocument, "#ebf");
    await expect(code).toHaveValue("#ebf");
    await expect(value).toHaveTextContent("#1a56db");
    typeKeys(canvasElement.ownerDocument, "f01");
    await expect(code).toHaveValue("#ebff01");
    await waitFor(() => expect(value).toHaveTextContent("#ebff01"));
  },
};

/** A short code counts once Enter is pressed or the picker is closed, and is then written out whole; a part of one doesn't. */
export const AShortCode: Story = {
  play: async ({ canvasElement }) => {
    const value = within(canvasElement).getByTestId("value");
    const code = await openCode(canvasElement);
    typeKeys(canvasElement.ownerDocument, "f80");
    await expect(value).toHaveTextContent("#1a56db");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(value).toHaveTextContent("#ff8800"));
    await expect(code).toHaveValue("#ff8800");
    code.focus();
    code.select();
    canvasElement.ownerDocument.execCommand("delete");
    typeKeys(canvasElement.ownerDocument, "#12");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(code).toHaveValue("#ff8800"));
    await expect(value).toHaveTextContent("#ff8800");
    code.focus();
    code.select();
    canvasElement.ownerDocument.execCommand("delete");
    typeKeys(canvasElement.ownerDocument, "0a0");
    await expect(value).toHaveTextContent("#ff8800");
    await userEvent.click(value);
    await waitFor(() => expect(value).toHaveTextContent("#00aa00"));
  },
};
