import { isTauri } from '#lib/core/platform/platform.ts';
import { DEMO_ROOT } from '#lib/app/native-project.ts';
import { BROWSER_ROOT, storageEstimate, webFolders } from '#lib/app/web-fs.ts';
import { filesState } from './state.svelte';

export type PlaceKind = 'home' | 'desktop' | 'documents' | 'downloads' | 'pictures' | 'music' | 'videos' | 'camera';

export interface Place {
	kind: PlaceKind;
	name: string;
	path: string;
}

export interface Drive {
	name: string;
	path: string;
	kind: 'fixed' | 'removable' | 'network' | 'optical' | 'other';
	total?: number;
	free?: number;
}

export interface Places {
	places: Place[];
	drives: Drive[];
}

/**
 * Standard folders and drives. In a browser: browser storage and the folders
 * the person picked (plus the demo folder during development).
 */
export async function loadPlaces(): Promise<Places> {
	let result: Places;
	if (!isTauri()) {
		const space = await storageEstimate();
		const picked = await webFolders().catch(() => []);
		result = {
			places: import.meta.env.DEV ? [{ kind: 'home', name: 'Demo Project', path: DEMO_ROOT }] : [],
			drives: [
				{ name: 'Browser Storage', path: BROWSER_ROOT, kind: 'fixed', total: space?.quota, free: space ? space.quota - space.used : undefined },
				...picked.map((f) => ({ name: f.name, path: f.path, kind: 'other' as const }))
			]
		};
	} else {
		const { invoke } = await import('#lib/core/platform/backend.ts');
		result = await invoke<Places>('fs_places');
	}
	// Folder windows of a drive or phone storage show its name, not "C:" or "0".
	const names: Record<string, string> = {};
	for (const d of result.drives) names[d.path] = d.name;
	for (const p of result.places) if (p.kind === 'home' && /^\/storage\//.test(p.path)) names[p.path] = p.name;
	filesState.placeNames = names;
	return result;
}

interface AndroidBridge {
	hasAllFilesAccess(): boolean;
	requestAllFilesAccess(): void;
}

/**
 * Android's "All files access", which shared storage (Download, DCIM, ...)
 * needs. Undefined on other systems, where folders are readable as usual.
 */
export function androidStorage(): { granted: () => boolean; request: () => void } | undefined {
	const bridge = (globalThis as { CreaCoreAndroid?: AndroidBridge }).CreaCoreAndroid;
	if (!bridge) return undefined;
	return { granted: () => bridge.hasAllFilesAccess(), request: () => bridge.requestAllFilesAccess() };
}
