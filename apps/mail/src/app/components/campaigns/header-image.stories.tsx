import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within, waitFor } from "storybook/test";
import { CampaignHeaderImage } from "./header-image";

/* The header image of a campaign in the editor. A made-up image, drawn here (no upload happens in stories). */

const IMAGE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><rect width="600" height="200" fill="#2f5bea"/><text x="300" y="112" font-family="sans-serif" font-size="32" fill="#fff" text-anchor="middle">December newsletter</text></svg>')}`;
const ID = "4f1c2a9e-0b6d-4a51-9c1e-7d2f3b8a6c10";

const meta = {
  title: "App/Campaign header image",
  component: CampaignHeaderImage,
  args: { campaignId: ID, image: "", src: "", editable: true },
  decorators: [
    (Story) => (
      <div className="m-4 max-w-md">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof CampaignHeaderImage>;

export default meta;
type Story = StoryObj<typeof meta>;

/** None yet: one place to choose a file, and what it takes. */
export const NoImage: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByRole("button", { name: "Choose an image" })).toBeVisible());
    await expect(canvas.queryByRole("button", { name: "Remove" })).toBeNull();
    await waitFor(() => expect(canvas.getByText(/up to 2 MB/)).toBeVisible());
  },
};

/** Picked: the image, Replace, and Remove (red, confirmed). */
export const WithImage: Story = {
  args: { image: "9a7e5c3b-1d2f-4e6a-8b0c-2f4d6e8a0b1c", src: IMAGE },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByRole("img", { name: "The campaign's header image" })).toBeVisible());
    await waitFor(() => expect(canvas.getByRole("button", { name: "Replace" })).toBeVisible());
    await userEvent.click(canvas.getByRole("button", { name: "Remove" }));
    const dialog = within(document.body).getByRole("alertdialog");
    await waitFor(() => expect(within(dialog).getByText("Remove the header image?")).toBeVisible());
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  },
};

/** A file that isn't an image is refused before anything is sent. */
export const WrongFile: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvasElement.querySelector<HTMLInputElement>('input[type="file"]')!;
    await userEvent.upload(input, new File(["%PDF-1.4"], "brochure.pdf", { type: "application/pdf" }), { applyAccept: false });
    await expect(canvas.getByRole("alert")).toHaveTextContent("Use a PNG, JPEG, GIF or WebP image.");
  },
};

/** A campaign written before uploads, with an image address: still sent with it, and can be replaced. */
export const FromAnAddress: Story = {
  args: { image: "https://example.com/header.png", src: "https://example.com/header.png" },
};

/** A campaign that started: the image is shown, nothing can change. */
export const ReadOnly: Story = {
  args: { image: "9a7e5c3b-1d2f-4e6a-8b0c-2f4d6e8a0b1c", src: IMAGE, editable: false },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("button", { name: "Replace" })).toBeNull();
  },
};
