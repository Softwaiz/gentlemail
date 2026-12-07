import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { CodeSamples, type Sample } from "./code-samples";

/*
 * The Quick reference on API & webhooks. In the app the colors come from Shiki on the server (highlight()); here
 * they're written out, so the story needs no highlighter.
 */

const sample: Sample = {
  title: "Send an email",
  sdk: 'import { GentleMail } from "gentlemail";\nawait mail.send({ to: "someone@example.com" });',
  http: "curl https://mail.example.com/api/v1/send \\\n  -H \"Authorization: Bearer $GENTLEMAIL_KEY\"",
  sdkTokens: [
    [{ content: "import", color: "#FF7B72" }, { content: " { GentleMail } " }, { content: "from", color: "#FF7B72" }, { content: " " }, { content: '"gentlemail"', color: "#A5D6FF" }, { content: ";" }],
    [{ content: "await", color: "#FF7B72" }, { content: " mail." }, { content: "send", color: "#D2A8FF" }, { content: "({ to: " }, { content: '"someone@example.com"', color: "#A5D6FF" }, { content: " });" }],
  ],
  httpTokens: [
    [{ content: "curl", color: "#FFA657" }, { content: " " }, { content: "https://mail.example.com/api/v1/send", color: "#A5D6FF" }, { content: " " }, { content: "\\", color: "#79C0FF" }],
    [{ content: "  " }, { content: "-H", color: "#79C0FF" }, { content: " " }, { content: '"Authorization: Bearer ', color: "#A5D6FF" }, { content: "$GENTLEMAIL_KEY" }, { content: '"', color: "#A5D6FF" }],
  ],
};

const meta = {
  title: "API & webhooks/Quick reference",
  component: CodeSamples,
  args: { samples: [sample], intro: { sdk: "Install gentlemail from npm.", http: "Base URL and a key." } },
  decorators: [
    (Story) => (
      <div className="max-w-3xl p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof CodeSamples>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Colored, and the text is the code as it is: switching to HTTP shows the curl command, colored too. */
export const Colored: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByText("import")).toHaveStyle({ color: "rgb(255, 123, 114)" });
    await expect(canvasElement.querySelector("pre")?.textContent).toBe(sample.sdk);
    await userEvent.click(c.getByRole("button", { name: "HTTP" }));
    await expect(canvasElement.querySelector("pre")?.textContent).toBe(sample.http);
  },
};

/** Without colors (if highlighting failed): the same code, plain. */
export const Plain: Story = {
  args: { samples: [{ ...sample, sdkTokens: undefined, httpTokens: undefined }] },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector("pre")?.textContent).toBe(sample.sdk);
  },
};
