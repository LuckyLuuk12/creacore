import { join } from '#lib/core/paths/paths.ts';
import { statPath } from './native-project';

/** Names of files that often hold passwords or keys. */
export const SECRET_FILES =
	'.env, .env.*, *.pem, *.key, *.pfx, *.p12, *.kdbx, *.keystore, *.jks, id_rsa*, id_ed25519*, id_ecdsa*, .ssh, .aws, .gnupg, .npmrc, .pypirc, .netrc, .git-credentials, secrets.*, credentials*.json';

/**
 * The parts of a path in the open folder as a plugin or an AI gives it:
 * relative, with slashes, and nothing hidden.
 */
export function safeParts(path: unknown): string[] {
	if (typeof path !== 'string' || !path || path.length > 1000) throw new Error('A path is needed.');
	const parts = path.replace(/\\/g, '/').split('/');
	for (const part of parts) {
		if (!part || part === '..' || part === '.') throw new Error(`"${path}" is not a path inside the open folder.`);
		// Hidden files hold keys and what other programs run (.git, .env, .vscode). `~1` is a short name for one on Windows.
		if (part.startsWith('.') || /~\d/.test(part)) throw new Error(`"${path}" is hidden, so it cannot be used.`);
		if (/[<>:"|?*\u0000-\u001f]|[. ]$/.test(part)) throw new Error(`"${path}" is not a valid path.`);
	}
	return parts;
}

/** The whole path of such a path, when it does not leave the folder through a link. */
export async function insideFolder(root: string | undefined, path: unknown): Promise<string> {
	if (!root) throw new Error('No folder is open.');
	let at = root;
	for (const part of safeParts(path)) {
		at = join(at, part);
		if ((await statPath(at).catch(() => null))?.isSymlink) throw new Error(`"${String(path)}" is a link, which cannot be followed.`);
	}
	return at;
}
