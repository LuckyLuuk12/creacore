import { isTauri } from '#lib/core/platform/platform.ts';
import { compareVersions, type Option } from './template';

/**
 * The newest versions of things, from where their makers publish them. A
 * template names a source and never an address, so it cannot make CreaCore
 * ask just any server. Only the names of versions are used.
 */

const cache = new Map<string, Promise<string>>();

async function fetchText(url: string): Promise<string> {
	if (!isTauri()) {
		const answer = await fetch(url, { signal: AbortSignal.timeout(10_000), credentials: 'omit', referrerPolicy: 'no-referrer' });
		if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
		return answer.text();
	}
	const { invoke } = await import('#lib/core/platform/backend.ts');
	const answer = await Promise.race([
		invoke<{ status: number; body: string }>('http_send', { request: { method: 'GET', url, headers: [] } }),
		new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${url} did not answer`)), 10_000))
	]);
	if (answer.status !== 200) throw new Error(`${url} answered ${answer.status}`);
	return new TextDecoder().decode(Uint8Array.from(atob(answer.body), (c) => c.charCodeAt(0)));
}

function get(url: string): Promise<string> {
	let text = cache.get(url);
	if (!text) {
		text = fetchText(url);
		cache.set(url, text);
		// Asked again next time.
		text.catch(() => cache.delete(url));
	}
	return text;
}

const VERSION = /^[A-Za-z0-9][A-Za-z0-9.+_-]*$/;
const UNFINISHED = /alpha|beta|snapshot|pre|rc|[-.]m\d|w\d\d[a-z]/i;

/** The versions in a list of a Maven repository, newest first. */
export const mavenVersions = (xml: string): string[] => [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1]!.trim()).filter((v) => VERSION.test(v)).sort((a, b) => compareVersions(b, a));

/** The version of Minecraft that a version of NeoForge is for: 21.1.268 is for 1.21.1, 26.3.0.119 for 26.3. */
export function neoForgeGame(version: string): string {
	const [a = 0, b = 0, c = 0] = version.split('.').map(Number);
	if (a < 26) return b ? `1.${a}.${b}` : `1.${a}`;
	return c ? `${a}.${b}.${c}` : `${a}.${b}`;
}

const maven = async (url: string): Promise<string[]> => mavenVersions(await get(`${url}/maven-metadata.xml`));
const FABRIC = 'https://maven.fabricmc.net/net/fabricmc';
const NEOFORGE = 'https://maven.neoforged.net/releases/net/neoforged/neoforge';

const plain = (versions: string[]): Option[] => versions.map((v) => ({ value: v, label: v }));
const uniq = (list: string[]) => [...new Set(list)];

/** The versions somebody can choose from. */
export async function versionOptions(source: string, min?: string): Promise<Option[]> {
	const from = (versions: string[]) => plain(uniq(versions).filter((v) => VERSION.test(v) && (!min || compareVersions(v, min) >= 0)).sort((a, b) => compareVersions(b, a)));
	switch (source) {
		case 'paper': {
			const { versions } = JSON.parse(await get('https://fill.papermc.io/v3/projects/paper')) as { versions: Record<string, string[]> };
			return from(Object.values(versions).flat().filter((v) => !UNFINISHED.test(v)));
		}
		case 'fabric': {
			const list = JSON.parse(await get('https://meta.fabricmc.net/v2/versions/game')) as { version: string; stable: boolean }[];
			return from(list.filter((v) => v.stable).map((v) => v.version));
		}
		case 'neoforge':
			return from((await maven(NEOFORGE)).filter((v) => !UNFINISHED.test(v)).map(neoForgeGame));
		case 'datapack':
		case 'resource-pack': {
			const list = source === 'datapack' ? (await import('#lib/modules/datapacks/pack.ts')).DATA_VERSIONS : (await import('#lib/modules/resource-pack/formats.ts')).VERSIONS;
			return [...list].reverse().map((v) => ({ value: String(v.format), label: `${v.label} (format ${v.format})` }));
		}
		default:
			throw new Error(`There is no source "${source}" for versions.`);
	}
}

/** The newest finished version of something, for a version of the game where that matters. */
export async function latestVersion(source: string, game?: string): Promise<string | undefined> {
	const [kind, name = ''] = source.split(':');
	const newest = (list: string[]) => list.find((v) => !UNFINISHED.test(v));
	switch (kind) {
		case 'fabric-loader': {
			const list = JSON.parse(await get('https://meta.fabricmc.net/v2/versions/loader')) as { version: string }[];
			return newest(list.map((v) => v.version));
		}
		case 'fabric-loom':
			return newest(await maven(`${FABRIC}/fabric-loom`));
		case 'fabric-api':
			return (await maven(`${FABRIC}/fabric-api/fabric-api`)).filter((v) => v.endsWith(`+${game}`)).find((v) => VERSION.test(v));
		case 'neoforge':
			return newest((await maven(NEOFORGE)).filter((v) => neoForgeGame(v) === game));
		case 'gradle-plugin':
			if (!/^[a-z0-9]+([.-][a-z0-9]+)+$/i.test(name)) return undefined;
			return newest(await maven(`https://plugins.gradle.org/m2/${name.replaceAll('.', '/')}/${name}.gradle.plugin`));
		case 'npm': {
			if (!/^(@[a-z0-9-_.]+\/)?[a-z0-9-_.]+$/.test(name)) return undefined;
			const { version } = JSON.parse(await get(`https://registry.npmjs.org/${name}/latest`)) as { version: string };
			return VERSION.test(version) ? version : undefined;
		}
		default:
			return undefined;
	}
}
