export const listDensities = ['compact', 'standard', 'comfortable'] as const;
export type ListDensity = (typeof listDensities)[number];

export function isListDensity(value: unknown): value is ListDensity {
	return listDensities.some(density => density === value);
}

export function listDensityOrDefault(value: unknown): ListDensity {
	return isListDensity(value) ? value : 'standard';
}

export function applyListDensity(value: unknown) {
	if (typeof document !== 'undefined') document.documentElement.dataset.listDensity = listDensityOrDefault(value);
}
