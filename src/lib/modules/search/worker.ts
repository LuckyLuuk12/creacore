/** Matches one file at a time off the main thread, so a slow regular expression can be stopped. */
import { searchText, type SearchQuery } from './query';

self.onmessage = (event: MessageEvent<{ text: string; query: SearchQuery; limit: number }>) => {
	const { text, query, limit } = event.data;
	self.postMessage(searchText(text, query, limit));
};
