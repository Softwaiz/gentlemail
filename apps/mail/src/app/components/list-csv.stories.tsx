import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within, userEvent } from 'storybook/test';
import { CsvImportView, csvRetryError, type CsvState } from './list-csv';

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
const meta = {
  title: 'Lists/CSV import', component: CsvImportView,
  args: { state, fields, delimiter: ',', onFile: () => {}, onDelimiter: () => {}, onMapping: () => {}, onPreview: () => {}, onConsent: () => {}, onImport: () => {}, onReset: () => {}, onReviewMapping: () => {} },
} satisfies Meta<typeof CsvImportView>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Upload: Story = {};
export const Mapping: Story = {
  args: { state: { ...state, parsed: { headers: ['email', 'first_name', 'company'], rows: [{ row: 2, values: ['ada@example.test', 'Ada', 'Acme'] }] } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('button', { name: 'Preview import' })).toBeEnabled();
    await expect(canvas.getAllByRole('combobox')).toHaveLength(4);
  },
};
export const Preview: Story = {
  args: { state: { ...state, phase: 'preview', results: rows, total: 3 } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('button', { name: 'Import subscribers' })).toBeDisabled();
    await expect(canvas.getByRole('checkbox')).not.toBeChecked();
    await userEvent.click(canvas.getByText('Row details (first 100)'));
    await expect(canvas.getByText('cam@example.test')).toBeVisible();
  },
};
export const Progress: Story = { args: { state: { ...state, phase: 'importing', results: rows.slice(0, 3), consent: true, busy: true, total: 300, completed: 100 } } };
export const Retry: Story = { render: (args) => <CsvImportView {...args} state={{ ...args.state, error: csvRetryError() }} />, args: { state: { ...state, phase: 'importing', results: rows.slice(0, 3), consent: true, total: 300, completed: 100 } } };
export const Finished: Story = { args: { state: { ...state, phase: 'done', results: rows, consent: true, total: 3, completed: 3 } } };
export const InvalidFile: Story = { args: { state: { ...state, error: 'Could not read this CSV. Use UTF-8, matching columns and closed quotes.' } } };

export const OneRowFinished: Story = { args: { state: { ...state, phase: "done", total: 1, completed: 1, results: rows.slice(0, 1) } } };
