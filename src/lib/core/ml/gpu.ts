/** Whether models can run on the graphics card here. For pages and workers; loads nothing. */

/** The web version's engine with WebGPU needs this (Chrome and Edge 137 and later). The app ships one that does not. */
const engineRuns = () => import.meta.env.VITE_TARGET !== 'web' || 'Suspending' in WebAssembly;

/** `half`: models of 16-bit numbers, which not every card can do. */
export async function graphicsCard(half = false): Promise<boolean> {
	if (!engineRuns()) return false;
	const { gpu } = navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } };
	try {
		const adapter = await gpu?.requestAdapter();
		return !!adapter && (!half || adapter.features.has('shader-f16'));
	} catch {
		return false;
	}
}
