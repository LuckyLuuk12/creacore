/** The six colours of JSON Canvas ("1" to "6"), in shades that read on dark and light. */
export const COLORS: { id: string; label: string; value: string }[] = [
	{ id: '1', label: 'Red', value: '#e5484d' },
	{ id: '2', label: 'Orange', value: '#e9823a' },
	{ id: '3', label: 'Yellow', value: '#d9a514' },
	{ id: '4', label: 'Green', value: '#3fa95c' },
	{ id: '5', label: 'Cyan', value: '#22a5b8' },
	{ id: '6', label: 'Purple', value: '#9470e0' }
];

/** CSS colour of a card or line. Files may hold anything here, so only the known forms count. */
export function cssColor(color: string | undefined): string | undefined {
	if (!color) return undefined;
	return COLORS.find((c) => c.id === color)?.value ?? (/^#[0-9a-f]{3,8}$/i.test(color) ? color : undefined);
}
