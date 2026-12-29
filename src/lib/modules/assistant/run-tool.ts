import type { Application } from '#lib/app/application.svelte.ts';
import { nativeErrorMessage } from '#lib/app/native-project.ts';
import type { Approvals } from './approvals.svelte';
import { toolsFor } from './tools/index';
import { Input } from './tools/tool';
import type { Call, Result } from './wire';

export interface Source {
	id: string;
	/** Name of a program outside; undefined for the chat. */
	from?: string;
	/** The folder of the chat. */
	root?: string;
}

/** Does what a model asked for. Whatever goes wrong is told to the model. */
export async function runTool(app: Application, approvals: Approvals, source: Source, call: Call, signal: AbortSignal): Promise<Result> {
	const failed = (text: string): Result => ({ id: call.id, name: call.name, text, failed: true });
	// Looked up now, so that a tool that was turned off is off at once.
	const tool = toolsFor(app, !!source.from).find((t) => t.name === call.name);
	if (!tool) return failed(`There is no tool "${call.name}", or it is turned off.`);
	if (!call.input) return failed('The input is not valid JSON. Write it again.');
	if (!source.from && app.project.root !== source.root) return failed('The person opened another folder, so this chat has no files any more.');
	const missing = tool.input.required?.filter((name) => call.input![name] === undefined);
	if (missing?.length) return failed(`This is missing: ${missing.join(', ')}.`);
	try {
		const output = await tool.run({ app, signal, approve: (request) => approvals.ask(source.id, source.from, request, signal) }, new Input(call.input));
		return { id: call.id, name: call.name, ...(typeof output === 'string' ? { text: output } : output) };
	} catch (error) {
		return failed(signal.aborted ? 'The person stopped this.' : nativeErrorMessage(error));
	}
}

/** What a call is about, for a line in the chat. */
export function aboutCall(app: Application, call: Call): string {
	try {
		return toolsFor(app).find((t) => t.name === call.name)?.about(new Input(call.input ?? {})) ?? '';
	} catch {
		return '';
	}
}
