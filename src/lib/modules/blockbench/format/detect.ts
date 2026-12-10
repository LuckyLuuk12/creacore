import { isBedrockGeometry } from './bedrock';
import type { ModelFormat } from './types';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Which kind of model a JSON text holds, or undefined when it is no model. */
export function detectModel(text: string): ModelFormat | undefined {
	// Cheap test first: most JSON files are not models.
	if (!/"(elements|parent|outliner|minecraft:geometry|geometry\.[^"]*|textures)"\s*:/.test(text.slice(0, 200_000))) return undefined;
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch {
		return undefined;
	}
	return detectJson(json);
}

export function detectJson(json: unknown): ModelFormat | undefined {
	if (!isObject(json)) return undefined;
	if (isObject(json.meta) && ('outliner' in json || 'elements' in json) && 'format_version' in json.meta) return 'bbmodel';
	if (isBedrockGeometry(json)) return 'bedrock';
	const elements = json.elements;
	if (Array.isArray(elements) && elements.every((e) => isObject(e) && Array.isArray(e.from) && Array.isArray(e.to))) return 'java';
	if (typeof json.parent === 'string' && (isObject(json.textures) || isObject(json.display) || json.elements === undefined) && !('dependencies' in json) && !('name' in json && 'version' in json)) return 'java';
	return undefined;
}
