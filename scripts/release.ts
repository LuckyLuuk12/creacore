/**
 * Release helper, used by .github/workflows/release.yml and by hand.
 *
 *   bun scripts/release.ts next            print the next release version
 *                                          (and write it to $GITHUB_OUTPUT)
 *   bun scripts/release.ts apply <version> write <version> into package.json,
 *                                          tauri.conf.json and Cargo.toml; with
 *                                          TAURI_UPDATER_PUBKEY set, also turn
 *                                          on the updater for this build
 *   bun scripts/release.ts set <version>   raise the base version by hand
 *                                          (same as apply, without the updater)
 *   bun scripts/release.ts notes <tag> [file] the commits since the previous v* tag
 *                                          as Markdown release notes (to file,
 *                                          else printed)
 *   bun scripts/release.ts updater-json    write latest.json for the draft release
 *                                          RELEASE_ID (tag TAG, version VERSION)
 *                                          from its .sig assets and upload it
 *   bun scripts/release.ts converter-tools publish the converter's optional tools that
 *                                          scripts/build-convert.ts packed, to the
 *                                          converter-tools release (docs/decisions/0069)
 *
 * See docs/decisions/0026-release-workflow.md.
 */
import { execFileSync, execSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readManifest } from './convert-tools.ts';
import { parseLog, releaseNotes } from './release/notes.ts';
import { updaterManifest } from './release/updater.ts';
import { formatVersion, msiProblem, nextVersion, parseVersion } from './release/version.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const path = (p: string) => `${root}${p}`;
const git = (args: string) => execSync(`git ${args}`, { cwd: root, encoding: 'utf8' }).trim();

function fail(message: string): never {
	console.error(`release: ${message}`);
	process.exit(1);
}

function baseVersion() {
	const pkg = JSON.parse(readFileSync(path('package.json'), 'utf8')) as { version: string };
	return parseVersion(pkg.version) ?? fail(`package.json version "${pkg.version}" is not MAJOR.MINOR.PATCH`);
}

function next() {
	const tags = git('tag --list "v*"').split('\n').filter(Boolean);
	const message = process.env.RELEASE_MESSAGE ?? git('log -1 --format=%B');
	const version = nextVersion(baseVersion(), tags, message);
	const problem = msiProblem(version);
	if (problem) fail(`${formatVersion(version)}: ${problem}. Raise the base with "bun scripts/release.ts set <version>".`);
	const text = formatVersion(version);
	console.log(text);
	if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${text}\ntag=v${text}\n`);
}

function apply(text: string | undefined, withUpdater: boolean) {
	const version = text ? parseVersion(text) : undefined;
	if (!version) fail(`expected a version like 1.2.3, got "${text ?? ''}"`);
	const problem = msiProblem(version);
	if (problem) fail(problem);
	const value = formatVersion(version);

	// package.json and tauri.conf.json: replace the field in place to keep formatting.
	for (const file of ['package.json', 'src-tauri/tauri.conf.json']) {
		const source = readFileSync(path(file), 'utf8');
		const updated = source.replace(/("version"\s*:\s*")[^"]*(")/, `$1${value}$2`);
		if (updated === source && !source.includes(`"version": "${value}"`)) fail(`no "version" field in ${file}`);
		writeFileSync(path(file), updated);
	}
	// Cargo.toml: the version of the [package] table.
	const cargo = readFileSync(path('src-tauri/Cargo.toml'), 'utf8');
	writeFileSync(path('src-tauri/Cargo.toml'), cargo.replace(/(\[package\][^[]*?\nversion\s*=\s*")[^"]*(")/, `$1${value}$2`));

	const pubkey = process.env.TAURI_UPDATER_PUBKEY?.trim();
	if (withUpdater && pubkey) {
		const repository = process.env.GITHUB_REPOSITORY ?? fail('GITHUB_REPOSITORY is needed for the updater endpoint');
		const conf = JSON.parse(readFileSync(path('src-tauri/tauri.conf.json'), 'utf8'));
		conf.bundle = { ...conf.bundle, createUpdaterArtifacts: true };
		conf.plugins = {
			...conf.plugins,
			updater: { pubkey, endpoints: [`https://github.com/${repository}/releases/latest/download/latest.json`] }
		};
		writeFileSync(path('src-tauri/tauri.conf.json'), `${JSON.stringify(conf, null, '\t')}\n`);
		console.log(`release: updater on, endpoint github.com/${repository}/releases/latest`);
	} else if (withUpdater) console.log('release: no TAURI_UPDATER_PUBKEY, building without the updater');
	console.log(`release: version ${value}`);
}

/** Runs the GitHub CLI (authenticated by GH_TOKEN) and returns its output. */
/**
 * Release notes for `tag` from the commits since the previous release tag:
 * up to the tag when it exists (to redo old notes), else up to HEAD.
 */
function notes(tag: string | undefined, file: string | undefined) {
	if (!tag) fail('usage: bun scripts/release.ts notes <tag> [file]');
	const tagged = git('tag --list "v*"').split('\n').includes(tag);
	const end = tagged ? tag : 'HEAD';
	let previous: string | undefined;
	try {
		previous = git(`describe --tags --abbrev=0 --match "v*" ${tagged ? `${tag}~1` : 'HEAD'}`);
	} catch {
		previous = undefined; // The first release.
	}
	const range = previous ? `${previous}..${end}` : end;
	const log = execFileSync('git', ['log', range, '--no-merges', '--format=%H%x1f%s%x1f%b%x1f%an%x1e'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
	const repository = process.env.GITHUB_REPOSITORY?.trim() || 'LuckyLuuk12/creacore';
	const text = releaseNotes(parseLog(log), { repository, previous, tag });
	if (file) writeFileSync(file, text);
	else console.log(text);
}

function gh(args: string[]): string {
	return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function updaterJson() {
	const env = (name: string) => process.env[name]?.trim() || fail(`${name} is not set`);
	const [repository, releaseId, tag, version] = [env('GITHUB_REPOSITORY'), env('RELEASE_ID'), env('TAG'), env('VERSION')];
	const assets = JSON.parse(gh(['api', `repos/${repository}/releases/${releaseId}/assets?per_page=100`, '--jq', '[.[] | {id, name}]'])) as { id: number; name: string }[];
	const signatures: Record<string, string> = {};
	for (const asset of assets.filter((a) => a.name.endsWith('.sig'))) {
		signatures[asset.name] = gh(['api', '-H', 'Accept: application/octet-stream', `repos/${repository}/releases/assets/${asset.id}`]);
	}
	if (!Object.keys(signatures).length) {
		console.log('release: no signed bundles, so no latest.json (updater off)');
		return;
	}
	// Download links of the published release; a draft's own links stop working once it is published.
	const manifest = updaterManifest(version, `https://github.com/${repository}/releases/download/${tag}`, signatures);
	const file = join(mkdtempSync(join(tmpdir(), 'creacore-')), 'latest.json');
	writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
	for (const old of assets.filter((a) => a.name === 'latest.json')) gh(['api', '-X', 'DELETE', `repos/${repository}/releases/assets/${old.id}`]);
	gh(['api', '-X', 'POST', '-H', 'Content-Type: application/json', '--input', file, `https://uploads.github.com/repos/${repository}/releases/${releaseId}/assets?name=latest.json`]);
	console.log(`release: latest.json for ${Object.keys(manifest.platforms).join(', ')}`);
}

/** The release that holds the downloads of every version (src-tauri/src/convert_tools.rs). */
const TOOLS_TAG = 'converter-tools';

/**
 * Uploads the packs this build refers to, unless they are there already.
 * They are named after their contents and stay, so that older versions of
 * the app can still get theirs. Builds for several platforms do this at the
 * same time, so losing a race is fine as long as the pack is there after it.
 */
function converterTools() {
	const repository = process.env.GITHUB_REPOSITORY?.trim() || fail('GITHUB_REPOSITORY is not set');
	const tools = readManifest(path('src-tauri/resources/convert'))?.tools ?? fail('there is no converter build with tools; run scripts/build-convert.ts');
	const releaseId = () => gh(['api', `repos/${repository}/releases/tags/${TOOLS_TAG}`, '--jq', '.id']).trim();
	const names = (id: string) => gh(['api', '--paginate', `repos/${repository}/releases/${id}/assets?per_page=100`, '--jq', '.[] | select(.state == "uploaded") | .name']).split('\n');
	let id: string;
	try {
		id = releaseId();
	} catch {
		const body = 'Tools the file converter of CreaCore downloads when a conversion needs them. Do not delete: installed versions of CreaCore refer to these files.';
		try {
			gh(['api', '-X', 'POST', `repos/${repository}/releases`, '-f', `tag_name=${TOOLS_TAG}`, '-f', 'name=Converter tools', '-f', `body=${body}`, '-F', 'prerelease=true', '-f', 'make_latest=false']);
		} catch {
			console.log(`release: another build made the ${TOOLS_TAG} release`);
		}
		id = releaseId();
	}
	const present = names(id);
	for (const { asset } of tools) {
		if (present.includes(asset)) {
			console.log(`release: ${asset} is there already`);
			continue;
		}
		try {
			gh(['api', '-X', 'POST', '-H', 'Content-Type: application/zip', '--input', path(`src-tauri/resources/convert-optional/${asset}`), `https://uploads.github.com/repos/${repository}/releases/${id}/assets?name=${asset}`]);
			console.log(`release: uploaded ${asset}`);
		} catch (error) {
			// Another build may be uploading it: give it time to finish.
			let there = false;
			for (let i = 0; i < 12 && !there; i++) {
				Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_000);
				there = names(id).includes(asset);
			}
			if (!there) throw error;
			console.log(`release: another build uploaded ${asset}`);
		}
	}
}

const [command, argument] = process.argv.slice(2);
if (command === 'next') next();
else if (command === 'apply') apply(argument, true);
else if (command === 'set') apply(argument, false);
else if (command === 'notes') notes(argument, process.argv[4]);
else if (command === 'updater-json') updaterJson();
else if (command === 'converter-tools') converterTools();
else fail('usage: bun scripts/release.ts next | apply <version> | set <version> | notes <tag> [file] | updater-json | converter-tools');
