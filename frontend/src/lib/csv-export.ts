import type { SearchState } from './search';

export type CsvColumn<Row> = { header: string; value: (row: Row) => unknown };
type ServerColumn = { key: string; columnName: string; comment: string | null };
type SearchExport<Row> = {
	endpoint: string;
	searchState: SearchState;
	columns?: ReadonlyArray<CsvColumn<Row>>;
	serverColumns?: boolean;
};

function spreadsheetText(value: unknown): string {
	const text = value == null ? '' : String(value);
	return /^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]/u.test(text) ? `'${text}` : text;
}

export function csvCell(value: unknown): string {
	const text = spreadsheetText(value);
	return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvContent<Row>(rows: Row[], columns: ReadonlyArray<CsvColumn<Row>>): string {
	return '\uFEFF' + [columns.map(column => csvCell(column.header)).join(','),
		...rows.map(row => columns.map(column => csvCell(column.value(row))).join(','))].join('\r\n');
}

export function clipboardContent<Row>(rows: Row[], columns: ReadonlyArray<CsvColumn<Row>>): string {
	// Plain-text spreadsheet paste splits cells on tabs and lines. Never let
	// field contents create a new cell or open a quoted multiline field.
	const cell = (value: unknown) => {
		const text = spreadsheetText(String(value ?? '').replace(/[\p{Cc}\u2028\u2029]+/gu, ' '));
		return /^[\s\p{Cf}]*"/u.test(text) ? "'" + text : text;
	};
	return [columns.map(column => cell(column.header)).join('\t'),
		...rows.map(row => columns.map(column => cell(column.value(row))).join('\t'))].join('\r\n');
}

export type PageSelection = {
	offset: number;
	limit: number;
	pageIds: number[];
	selectedIds: number[];
	format: 'copy' | 'csv';
	signal: AbortSignal;
};

export async function searchCsv<Row extends object>(options: SearchExport<Row> & { selection?: PageSelection }, fetcher: typeof fetch = fetch): Promise<string> {
	// Svelte state can contain proxies. Serialize once before the first await so
	// edits, sorting and saved-filter changes cannot alter later export requests.
	const selection = options.selection && {
		...options.selection, pageIds: [...options.selection.pageIds], selectedIds: [...options.selection.selectedIds]
	};
	const snapshot = JSON.parse(JSON.stringify({ definition: { ...options.searchState.definition, limit: selection?.limit ?? 500 },
		visibleSearch: options.searchState.visibleSearch, searchLocale: options.searchState.searchLocale }));
	const rows: Row[] = [];
	let columns = options.columns;
	let offset = selection?.offset ?? 0, total = 0;
	do {
		const response = await fetcher(options.endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
			signal: selection?.signal,
			body: JSON.stringify({ ...snapshot, offset, ...(options.serverColumns ? { includeColumns: Boolean(selection) || offset === 0 } : {}) }) });
		if (!response.ok) throw new Error('CSV export request failed');
		const payload = await response.json() as { data: Row[]; meta: { total: number; columns?: ServerColumn[] } };
		if (!Array.isArray(payload.data) || !Number.isSafeInteger(payload.meta?.total) || payload.meta.total < 0) throw new Error('Invalid CSV export response');
		if (selection || offset === 0) {
			total = payload.meta.total;
			if (options.serverColumns) columns = payload.meta.columns?.map(column => ({ header: column.comment?.trim() || column.columnName,
				value: (row: Row) => (row as Record<string, unknown>)[column.key] }));
		}
		if (!columns?.length) throw new Error('CSV export columns unavailable');
		if (selection) {
			selection.signal.throwIfAborted();
			const { pageIds, selectedIds } = selection;
			const ids = new Set(selectedIds);
			if (!ids.size || ids.size !== selectedIds.length || new Set(pageIds).size !== pageIds.length ||
				pageIds.length !== payload.data.length || pageIds.length !== Math.min(selection.limit, total - offset) ||
				payload.data.some((row, index) => (row as {id: number}).id !== pageIds[index])) {
				throw new Error('Export page changed');
			}
			const selected = payload.data.filter((_, index) => ids.has(pageIds[index]));
			if (selected.length !== ids.size) throw new Error('Selection changed');
			return selection.format === 'copy' ? clipboardContent(selected, columns) : csvContent(selected, columns);
		}
		if (!payload.data.length && offset < total) throw new Error('CSV export ended before all rows were retrieved');
		rows.push(...payload.data); offset += payload.data.length;
	} while (offset < total);
	return csvContent(rows, columns!);
}

export function downloadCsv(content: string, filename: string): void {
	const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
	const anchor = document.createElement('a');
	anchor.href = url; anchor.download = filename; document.body.appendChild(anchor);
	try { anchor.click(); } finally { anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 0); }
}

export function csvFilename(prefix: string, date = new Date()): string {
	return `${prefix}-${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}.csv`;
}
