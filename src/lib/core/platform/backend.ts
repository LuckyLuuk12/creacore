/**
 * Calls to the native side. Used instead of Tauri's own module, so that calls
 * that fail or hang show in Output. Import it only when needed
 * (`await import(...)`): the web version has no native side.
 */
import { invoke as call, type InvokeArgs, type InvokeOptions } from '@tauri-apps/api/core';
import { logged } from './backend-log';

export { Channel, convertFileSrc } from '@tauri-apps/api/core';

export function invoke<T>(command: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
	return logged(command, args, () => call<T>(command, args, options));
}
