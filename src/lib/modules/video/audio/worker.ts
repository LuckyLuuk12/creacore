import { run, type Task } from './work';

self.onmessage = (event: MessageEvent<{ id: number; task: Task }>) => {
	const { id, task } = event.data;
	try {
		self.postMessage({ id, result: run(task) });
	} catch (error) {
		self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
	}
};
