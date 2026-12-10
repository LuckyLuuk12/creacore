/** Messages between the app and the extension host worker. */

export interface EditorSnapshot {
	path: string;
	languageId: string;
	text: string;
	dirty: boolean;
	/** Selections as [anchorLine, anchorCharacter, activeLine, activeCharacter], zero-based. */
	selections?: [number, number, number, number][];
}

/** A change in the editor's text, by offsets into it (line breaks counted as one character). */
export interface TextChange {
	from: number;
	to: number;
	insert: string;
}

export interface HostState {
	workspaceFolder?: string;
	/** `vscode.settings` (user values by full key) and each extension's defaults. */
	settings: Record<string, unknown>;
	editor?: EditorSnapshot;
}

export type ToWorker =
	| { type: 'init'; state: HostState }
	| { type: 'load'; id: string; extensionPath: string; main: string; files: Record<string, string>; manifest: unknown; defaults: Record<string, unknown>; mementos: Record<string, string> }
	| { type: 'activate'; id: string; requestId: number }
	| { type: 'command'; command: string; args: unknown[]; requestId: number }
	| { type: 'state'; state: Partial<HostState> }
	| { type: 'result'; requestId: number; value?: unknown; error?: string };

export type FromWorker =
	| { type: 'call'; requestId: number; method: string; args: unknown[] }
	| { type: 'result'; requestId: number; value?: unknown; error?: string }
	| { type: 'unsupported'; id: string; api: string }
	| { type: 'log'; id: string; level: 'info' | 'warn' | 'error'; message: string };
