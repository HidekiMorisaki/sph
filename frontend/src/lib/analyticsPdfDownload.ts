import { requestAnalytics } from '#lib/analyticsRequests.js';
import { createAnalyticsPdf } from '#lib/analyticsPdf.js';
import type { LocalizationSettings } from '#lib/localization.js';
import { loadPdfFont } from '#lib/pdfFont.js';

export type AnalyticsPdfSelection = { referenceDate: string; fromMonth: string; toMonth: string };
export async function prepareAnalyticsPdfDownload(selection: AnalyticsPdfSelection, settings: LocalizationSettings, fetcher: typeof fetch = fetch, signal?: AbortSignal) {
	const font = await loadPdfFont(fetcher);
	// Use the exact same server-side access check as the page, on every download.
	// A cached screen or font must never substitute for a fresh authorized API response.
	signal?.throwIfAborted();
	const data = await requestAnalytics(selection, fetcher, signal);
	signal?.throwIfAborted();
	if (data.period?.fromMonth !== selection.fromMonth || data.period?.toMonth !== selection.toMonth) throw new Error('PDF period mismatch');
	return { ...createAnalyticsPdf(data, settings, font), data };
}
