import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within, userEvent, waitFor } from 'storybook/test';
import { CsvImportView, csvRetryError, type CsvState } from './csv';

const fields = [{ key: 'company', label: 'Company', type: 'text' as const, position: 0 }];
const state: CsvState = { mapping: ['email', 'first_name', 'field:company'], results: [], phase: 'mapping', busy: false, consent: false, completed: 0, total: 0, error: null };
const rows = [
  { row: 2, email: 'ada@example.test', outcome: 'added' as const },
  { row: 3, email: 'bob@example.test', outcome: 'updated' as const },
  { row: 4, email: 'cam@example.test', outcome: 'left' as const },
  { row: 5, email: 'erased@example.test', outcome: 'erased' as const },
  { row: 6, email: 'invalid', outcome: 'invalid_email' as const },
  { row: 7, email: 'ada@example.test', outcome: 'duplicate' as const },
];
const parsed = { headers: ['email', 'first_name', 'company'], rows: [{ row: 2, values: ['ada@example.test', 'Ada', 'Acme'] }] };
const meta = {
  title: 'Lists/CSV import', component: CsvImportView,
  args: { open: true, onOpenChange: () => {}, state, fields, delimiter: ',', onFile: () => {}, onDelimiter: () => {}, onMapping: () => {}, onPreview: () => {}, onConsent: () => {}, onImport: () => {}, onReset: () => {}, onReviewMapping: () => {} },
} satisfies Meta<typeof CsvImportView>;
export default meta;
type Story = StoryObj<typeof meta>;
/** Step 1: the file. The dialog opens on it. */
export const Upload: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await waitFor(() => expect(page.getByRole('dialog', { name: 'Import CSV' })).toBeVisible());
    await waitFor(() => expect(page.getByText('Choose a CSV file, or drop it here')).toBeVisible());
    await expect(page.getByRole('listitem', { current: 'step' })).toHaveTextContent('File');
  },
};
export const Mapping: Story = {
  args: { state: { ...state, parsed } },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await expect(page.getByRole('button', { name: 'Preview import' })).toBeEnabled();
    await expect(page.getAllByRole('combobox')).toHaveLength(3);
    await expect(page.getByRole('listitem', { current: 'step' })).toHaveTextContent('Columns');
  },
};
export const Preview: Story = {
  args: { state: { ...state, parsed, phase: 'preview', results: rows, total: 3 } },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const start = page.getByRole('button', { name: 'Import 3 people' });
    await expect(start).toBeDisabled();
    await waitFor(() => expect(page.getByText('cam@example.test')).toBeVisible());
    await userEvent.click(page.getByRole('checkbox'));
  },
};
/** Saving: the dialog can't be closed until the batch in flight is done. */
export const Progress: Story = { play: async ({ canvasElement }) => { await expect(within(canvasElement.ownerDocument.body).queryByRole('button', { name: 'Close' })).toBeNull(); }, args: { state: { ...state, parsed, phase: 'importing', results: rows.slice(0, 3), consent: true, busy: true, total: 300, completed: 100 } } };
export const Retry: Story = { render: (args) => <CsvImportView {...args} state={{ ...args.state, error: csvRetryError() }} />, args: { state: { ...state, parsed, phase: 'importing', results: rows.slice(0, 3), consent: true, total: 300, completed: 100 } } };
export const Finished: Story = { args: { state: { ...state, parsed, phase: 'done', results: rows, consent: true, total: 3, completed: 3 } } };
export const InvalidFile: Story = { args: { state: { ...state, error: 'Could not read this CSV. Use UTF-8, matching columns and closed quotes.' } } };

export const OneRowFinished: Story = { args: { state: { ...state, parsed, phase: "done", total: 1, completed: 1, results: rows.slice(0, 1) } } };
