import type { Meta, StoryObj } from "@storybook/react-vite";
import type { Editor } from "@tiptap/core";
import { useEffect, useRef, useState } from "react";
import { expect, userEvent, within } from "storybook/test";
import { CanvasMenu } from "./canvas";
import { createInlineEditor, editorCss, EDITING } from "./inline-text";
import { TextMenu } from "./text-menu";

/*
 * The text menu over a text being typed into (PRD 36, phase 2a), on its own: a made-up paragraph in a white card that
 * stands in for the email, so the menu and the marks can be tried without the canvas's frame.
 */

const TEXT = '<p>Hello {{first_name | "there"}}, here\'s what we made <strong>this month</strong>, and <a href="https://example.com/news">three things</a> worth a look.</p>';
const FIELDS = [{ key: "company", label: "Company" }];

function Demo({ html, heading }: { html: string; heading: boolean }) {
  const mount = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [braces, setBraces] = useState<{ at: number; rect: DOMRect } | null>(null);
  useEffect(() => {
    const ed = createInlineEditor({
      mount: mount.current!,
      html,
      heading,
      onChange: () => {},
      onBraces: (at) => {
        const c = ed.view.coordsAtPos(at);
        setBraces({ at, rect: new DOMRect(c.left, c.top, 1, c.bottom - c.top) });
      },
      onSelection: () => {},
    });
    setEditor(ed);
    return () => ed.destroy();
  }, [html, heading]);
  return (
    <div className="grid w-[560px] gap-3 p-8">
      <style>{editorCss({ color: "#222222", link: "#1a56db", font: "inherit" })}</style>
      <div className="justify-self-end">{editor && <CanvasMenu><TextMenu editor={editor} heading={heading} fields={FIELDS} braces={braces} onBracesClose={() => setBraces(null)} /></CanvasMenu>}</div>
      <div className="rounded-xl bg-white p-6 text-base leading-relaxed text-[#222222] outline-2 outline-violet">
        <div ref={mount} className={EDITING} data-testid="text" />
      </div>
    </div>
  );
}

const meta = {
  title: "Campaigns/Builder/Text menu",
  component: Demo,
  args: { html: TEXT, heading: false },
} satisfies Meta<typeof Demo>;
export default meta;
type Story = StoryObj<typeof meta>;

/** A text: marks, a link, lists and a variable. The variable is tinted as written. */
export const Text: Story = {};

/** A heading alone: no lists. */
export const Heading: Story = { args: { html: "<h2>Three new pieces</h2>", heading: true } };

/** With the caret in bold words, Bold shows pressed; pressing it takes the bold away. */
export const BoldFollowsTheCaret: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByText("this month"));
    const bold = c.getByRole("button", { name: "Bold" });
    await expect(bold).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(c.getByText("Hello", { exact: false }), { offset: { x: 4, y: 4 } } as never);
    await expect(bold).toHaveAttribute("aria-pressed", "false");
  },
};
