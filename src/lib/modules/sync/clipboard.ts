/**
 * The shared clipboard (docs/decisions/0043), off until turned on for a
 * device on both sides. Only text copied inside CreaCore is sent: watching
 * the system clipboard would also pass on what a password manager puts there.
 */
import type { Application } from '#lib/app/application.svelte.ts';
import { isMobile } from '#lib/core/platform/platform.ts';
import { net } from './api';
import { sync } from './state.svelte';

const MAX_LENGTH = 1024 * 1024;

/** The text a copy or cut put on the clipboard. */
export function copiedText(event: ClipboardEvent): string {
	// An editor that fills the clipboard itself (prevents the default) says what it is.
	if (event.defaultPrevented) return event.clipboardData?.getData('text/plain') ?? '';
	const field = document.activeElement;
	if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
		if (field instanceof HTMLInputElement && field.type === 'password') return '';
		return field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0);
	}
	return document.getSelection()?.toString() ?? '';
}

export function shareCopies(): () => void {
	const onCopy = (event: ClipboardEvent) => {
		if (!sync.status?.peers.some((p) => p.clipboard && p.connected)) return;
		const text = copiedText(event);
		if (text && text.length <= MAX_LENGTH) void net.sendClipboard(text).catch(() => undefined);
	};
	// On the window, after the editors handled it.
	window.addEventListener('copy', onCopy);
	window.addEventListener('cut', onCopy);
	return () => {
		window.removeEventListener('copy', onCopy);
		window.removeEventListener('cut', onCopy);
	};
}

export async function takeText(app: Application, from: string, text: string): Promise<void> {
	const put = async () => {
		if (isMobile) await navigator.clipboard.writeText(text);
		else await net.setClipboardText(text);
	};
	try {
		await put();
		app.notifications.notify({ title: `Copied from "${from}"`, timeout: 2000 });
	} catch {
		// A phone only lets the app in front, after a tap, write the clipboard.
		app.notifications.notify({
			title: `Text from "${from}"`,
			message: text.length > 80 ? `${text.slice(0, 80)}…` : text,
			actions: [{ label: 'Copy', run: () => void navigator.clipboard.writeText(text) }]
		});
	}
}
