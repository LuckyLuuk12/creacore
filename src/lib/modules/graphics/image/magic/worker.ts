import { findObject, type Aim, type Picture } from './cut';

self.onmessage = (event: MessageEvent<{ id: number; picture: Picture; aim: Aim }>) => {
	const { id, picture, aim } = event.data;
	try {
		const mask = findObject(picture, aim);
		(self as unknown as Worker).postMessage({ id, mask }, [mask.buffer]);
	} catch (error) {
		self.postMessage({ id, message: error instanceof Error ? error.message : String(error) });
	}
};
