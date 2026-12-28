import { newIdentity } from './crypto';

let ready: Promise<CryptoKeyPair> | undefined;

/** This device's lasting key pair, by which people who met before are recognised. Made the first time it is needed. */
export function identity(): Promise<CryptoKeyPair> {
	return (ready ??= load().catch(newIdentity));
}

async function load(): Promise<CryptoKeyPair> {
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		const open = indexedDB.open('creacore-live', 1);
		open.onupgradeneeded = () => open.result.createObjectStore('keys');
		open.onsuccess = () => resolve(open.result);
		open.onerror = () => reject(open.error);
	});
	const store = (mode: IDBTransactionMode) => db.transaction('keys', mode).objectStore('keys');
	const done = <T>(request: IDBRequest<T>) =>
		new Promise<T>((resolve, reject) => {
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
	try {
		const known = (await done(store('readonly').get('own'))) as CryptoKeyPair | undefined;
		if (known) return known;
		const made = await newIdentity();
		// The browser keeps the key itself: it cannot be copied out of it.
		await done(store('readwrite').put(made, 'own'));
		return made;
	} finally {
		db.close();
	}
}
