import type { Application } from '#lib/app/application.svelte.ts';
import type { Picture } from '../wire';

/** What a person is asked to agree to. */
export type Proposal =
	/** A text that is made or changed: shown as a comparison. */
	| { kind: 'text'; path: string; before?: string; after: string }
	/** Another change, told in lines. */
	| { kind: 'change'; title: string; path?: string; lines: string[] }
	| { kind: 'command'; command: string; folder: string };

export interface Request {
	proposal: Proposal;
	/** Asked even when edits are accepted by themselves: it cannot be undone here, or it can run something. */
	always?: boolean;
}

/** Said to the model, so that it does not try the same in another way. */
export class Refused extends Error {
	constructor(reason?: string) {
		super(reason ? `The person did not accept this and says: ${reason}` : 'The person did not accept this. Do not try it in another way: ask what they want instead.');
	}
}

export interface Context {
	app: Application;
	signal: AbortSignal;
	/** Waits for the person. Throws `Refused` when they do not want it. */
	approve(request: Request): Promise<void>;
}

export type Output = string | { text: string; picture?: Picture };

export interface Tool {
	name: string;
	description: string;
	/** JSON schema of the input. */
	input: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
	/** `read` changes nothing; `run` starts programs. */
	kind: 'read' | 'edit' | 'run';
	/** What it does with this input, for the chat: one of the texts in `texts.ts` and what it is about. */
	about(input: Input): string;
	run(context: Context, input: Input): Promise<Output>;
}

/** What a model filled in. Nothing about it is certain. */
export class Input {
	constructor(readonly values: Record<string, unknown>) {}

	text(name: string, fallback?: string): string {
		const value = this.values[name];
		if (typeof value === 'string') return value;
		if (typeof value === 'number') return String(value);
		if (fallback !== undefined && (value === undefined || value === null)) return fallback;
		throw new Error(`"${name}" has to be a text.`);
	}
	maybe(name: string): string | undefined {
		const value = this.values[name];
		return value === undefined || value === null || value === '' ? undefined : this.text(name);
	}
	number(name: string): number | undefined {
		const value = this.values[name];
		if (value === undefined || value === null || value === '') return undefined;
		const number = typeof value === 'number' ? value : Number(value);
		if (!Number.isFinite(number)) throw new Error(`"${name}" has to be a number.`);
		return number;
	}
	need(name: string): number {
		const value = this.number(name);
		if (value === undefined) throw new Error(`"${name}" is missing.`);
		return value;
	}
	flag(name: string): boolean {
		return this.values[name] === true || this.values[name] === 'true';
	}
	has(name: string): boolean {
		return this.values[name] !== undefined && this.values[name] !== null;
	}
	list(name: string): unknown[] {
		let value = this.values[name];
		// Small models write a list as text.
		if (typeof value === 'string' && value.trim().startsWith('[')) {
			try {
				value = JSON.parse(value);
			} catch {
				// Told below.
			}
		}
		if (value === undefined || value === null) return [];
		if (!Array.isArray(value)) throw new Error(`"${name}" has to be a list.`);
		return value;
	}
	/** A list of objects. */
	items(name: string): Input[] {
		return this.list(name).map((v) => {
			if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`"${name}" has to be a list of objects.`);
			return new Input(v as Record<string, unknown>);
		});
	}
}

export const MOST_TEXT = 60_000;

/** A result that fits: what is left out is said. */
export function capped(text: string, hint = ''): string {
	return text.length <= MOST_TEXT ? text : `${text.slice(0, MOST_TEXT)}\n[${text.length - MOST_TEXT} more characters are left out.${hint ? ` ${hint}` : ''}]`;
}

export const string = (description: string) => ({ type: 'string', description });
export const number = (description: string) => ({ type: 'number', description });
export const boolean = (description: string) => ({ type: 'boolean', description });
export const PATH = string('Path from the open folder, with forward slashes, such as docs/plan.md');
