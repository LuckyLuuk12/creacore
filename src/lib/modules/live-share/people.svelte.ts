import type { Application } from '#lib/app/application.svelte.ts';
import { PersistedDocument } from '#lib/core/persistence/persisted-document.ts';
import { t } from '#lib/i18n/index.ts';
import { cleanName, cleanProfile, MAX_NAME, MAX_PICTURE, type Profile } from './protocol';

interface Stored {
	profile?: Profile;
	/** People from earlier sessions: the lasting id of their device, and the name they had. */
	known: { id: string; name: string }[];
}

const MOST_KNOWN = 200;
const PICTURE_SIZE = 96;

/** This person's name and picture, and who they met before. All of it stays on this device; others get the name and picture when they connect. */
export class People {
	profile = $state.raw<Profile>({ name: '' });
	known = $state.raw<Stored['known']>([]);
	/** Told when somebody waits at the door. */
	asks: (name: string) => void = () => undefined;
	#store: PersistedDocument<Stored>;

	constructor(private readonly app: Application) {
		this.#store = new PersistedDocument<Stored>(app.storage, {
			key: 'live-share',
			version: 1,
			defaults: () => ({ known: [] }),
			onError: (error, phase) => app.log.error(`Live Share people ${phase} failed`, error)
		});
	}

	async load(): Promise<this> {
		await this.#store.load();
		const { profile, known } = this.#store.value;
		if (profile) this.profile = { ...cleanProfile(profile), name: cleanName(profile.name, '') };
		this.known = Array.isArray(known) ? known : [];
		return this;
	}

	setProfile(profile: Profile): void {
		this.profile = { ...cleanProfile(profile), name: cleanName(profile.name, '') };
		this.#store.update((d) => {
			d.profile = this.profile;
		});
	}

	/** Asks for a name the first time. Returns false when cancelled. */
	async named(): Promise<boolean> {
		if (this.profile.name) return true;
		const name = await this.app.dialogs.prompt({
			title: t('What is your name?'),
			message: t('The people you work with see it. You can change it, and add a picture, in the Live Share panel. It is kept on this device; there is no account.'),
			okLabel: t('Continue'),
			validate: (value) => (!cleanName(value, '') ? t('Type a name') : [...value.trim()].length > MAX_NAME ? t('At most {0} characters', MAX_NAME) : undefined)
		});
		if (!name) return false;
		this.setProfile({ ...this.profile, name });
		return true;
	}

	seen(id: string | undefined, name: string): 'known' | 'other' | 'new' {
		if (id && this.known.some((k) => k.id === id)) return 'known';
		return this.known.some((k) => k.name.toLowerCase() === name.toLowerCase()) ? 'other' : 'new';
	}

	remember(id: string | undefined, name: string): void {
		if (!id) return;
		this.known = [{ id, name }, ...this.known.filter((k) => k.id !== id)].slice(0, MOST_KNOWN);
		this.#store.update((d) => {
			d.known = this.known;
		});
	}

	forgetAll(): void {
		this.known = [];
		this.#store.update((d) => {
			d.known = [];
		});
	}

	/** How to find a way to the other device: which address this one has seen from outside, and an own relay if there is one. */
	iceServers(): RTCIceServer[] {
		const { settings } = this.app;
		const servers: RTCIceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }];
		const relay = (settings.get('liveShare.relay') ?? '').trim();
		if (/^turns?:/.test(relay)) servers.push({ urls: relay, username: settings.get('liveShare.relayUser') ?? '', credential: settings.get('liveShare.relayPassword') ?? '' });
		return servers;
	}
}

/** A picture as small as it is shown. Drawing it again leaves out what cameras add, such as the place. */
export async function smallPicture(file: Blob): Promise<string> {
	const image = await createImageBitmap(file);
	const side = Math.min(image.width, image.height);
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = PICTURE_SIZE;
	canvas.getContext('2d')!.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, PICTURE_SIZE, PICTURE_SIZE);
	image.close();
	for (const quality of [0.85, 0.6, 0.3]) {
		const url = canvas.toDataURL('image/webp', quality);
		if (url.length <= MAX_PICTURE) return url;
	}
	throw new Error(t('This picture cannot be made small enough'));
}
