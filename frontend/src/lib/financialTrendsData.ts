import type { FinancialCurrency } from '#lib/financial-currency.js';

export type FinancialTrend = {
	year: number;
	branchCount: number;
	unavailable: boolean;
	revenue: string | null;
	variableCost: string | null;
	fixedCost: string | null;
	netProfit: string | null;
};

export type FinancialTrendsResult = {
	totals: FinancialTrend[];
	branches: { branchId: number; branchName: string; data: FinancialTrend[] }[];
};

export type FinancialTrendsResponse = {
	data: FinancialTrendsResult;
	meta: { startYear: number; endYear: number; currency: FinancialCurrency; basis: 'calendar' | 'fiscal'; fiscalStartMonth: number };
};

export type FinancialTrendSegment = 'variableCost' | 'fixedCost' | 'profit' | 'loss';
export const financialTrendSeries: { key: FinancialTrendSegment; label: 'variableLegend' | 'fixedLegend' | 'profitLegend' | 'lossLegend'; color: string }[] = [
	{ key: 'variableCost', label: 'variableLegend', color: '#5f8cff' },
	{ key: 'fixedCost', label: 'fixedLegend', color: '#ffbd78' },
	{ key: 'profit', label: 'profitLegend', color: '#ed56c1' },
	{ key: 'loss', label: 'lossLegend', color: '#f5a4cf' }
];

export function financialTrendSegmentValue(point: FinancialTrend, key: FinancialTrendSegment): number {
	if (point.revenue === null || point.netProfit === null) return 0;
	if (key === 'profit') return Math.max(0, Number(point.netProfit));
	if (key === 'loss') return Math.max(0, -Number(point.netProfit));
	return Number(point[key] ?? 0);
}

// REST amounts are already rounded in the selected currency. Keep changes exact, even for large totals.
function minorUnits(value: string, currency: FinancialCurrency) {
	const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
	const digits = currency === 'JPY' ? whole : whole + fraction.padEnd(2, '0');
	return BigInt(digits) * (value.startsWith('-') ? -1n : 1n);
}

export function profitChange(point: FinancialTrend, previous: FinancialTrend | undefined, currency: FinancialCurrency) {
	if (!previous || previous.year !== point.year - 1 || previous.netProfit === null || point.netProfit === null) return null;
	const change = minorUnits(point.netProfit, currency) - minorUnits(previous.netProfit, currency);
	if (currency === 'JPY') return change.toString();
	const digits = (change < 0n ? -change : change).toString().padStart(3, '0');
	return (change < 0n ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2);
}

export function netMargin(point: FinancialTrend) {
	if (point.revenue === null || point.netProfit === null || Number(point.revenue) === 0) return null;
	return Number(point.netProfit) / Number(point.revenue);
}
