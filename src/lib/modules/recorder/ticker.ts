/** A steady tick. In a worker, because timers of a page that is not in view run only once a second. */
let timer: ReturnType<typeof setInterval> | undefined;
self.onmessage = (event: MessageEvent<number>) => {
	clearInterval(timer);
	timer = event.data > 0 ? setInterval(() => self.postMessage(0), 1000 / event.data) : undefined;
};
