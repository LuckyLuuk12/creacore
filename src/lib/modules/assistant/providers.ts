/** The AI services and programs that can be chosen, with what is usual for each filled in. */

/** How requests are written: as OpenAI does, which most others copied, or as Anthropic does. */
export type Style = 'openai' | 'anthropic';
export type AgentKind = 'claude' | 'codex' | 'gemini';

export interface Template {
	id: string;
	name: string;
	/**
	 * - `cloud`: a service on the internet, with a key.
	 * - `local`: a server on this computer or in the home network.
	 * - `agent`: a program with a command line.
	 */
	kind: 'cloud' | 'local' | 'agent';
	style: Style;
	/** Without the last part, such as `/chat/completions`. */
	url: string;
	/** Where to get a key, or the program. */
	site?: string;
	/** One sentence about what it needs. */
	about: string;
	/** Tells how many tokens an answer took when asked to. */
	usage?: boolean;
	agent?: AgentKind;
}

export const TEMPLATES: readonly Template[] = [
	{ id: 'openai', name: 'OpenAI', kind: 'cloud', style: 'openai', url: 'https://api.openai.com/v1', site: 'https://platform.openai.com/api-keys', about: 'Needs an API key. You pay OpenAI for what you use, apart from a ChatGPT subscription.', usage: true },
	{ id: 'anthropic', name: 'Anthropic', kind: 'cloud', style: 'anthropic', url: 'https://api.anthropic.com/v1', site: 'https://platform.claude.com/settings/keys', about: 'Needs an API key. You pay Anthropic for what you use, apart from a Claude subscription.' },
	{ id: 'gemini', name: 'Google Gemini', kind: 'cloud', style: 'openai', url: 'https://generativelanguage.googleapis.com/v1beta/openai', site: 'https://aistudio.google.com/apikey', about: 'Needs an API key from Google AI Studio.' },
	{ id: 'mistral', name: 'Mistral', kind: 'cloud', style: 'openai', url: 'https://api.mistral.ai/v1', site: 'https://console.mistral.ai/api-keys', about: 'Needs an API key.' },
	{ id: 'openrouter', name: 'OpenRouter', kind: 'cloud', style: 'openai', url: 'https://openrouter.ai/api/v1', site: 'https://openrouter.ai/keys', about: 'Needs one API key for models of many companies.', usage: true },
	{ id: 'ollama', name: 'Ollama', kind: 'local', style: 'openai', url: 'http://localhost:11434/v1', site: 'https://ollama.com', about: 'Runs models on your own computer, except those with "cloud" in their name.' },
	{ id: 'lmstudio', name: 'LM Studio', kind: 'local', style: 'openai', url: 'http://localhost:1234/v1', site: 'https://lmstudio.ai', about: 'Runs models on your own computer. Turn on its local server first.' },
	{ id: 'llamacpp', name: 'llama.cpp', kind: 'local', style: 'openai', url: 'http://localhost:8080/v1', about: 'Its server (llama-server), started with --jinja so that the model can use tools.' },
	{ id: 'claude-code', name: 'Claude Code', kind: 'agent', style: 'anthropic', url: '', site: 'https://code.claude.com', about: 'Uses the program as you installed it and signed in to it.', agent: 'claude' },
	{ id: 'codex', name: 'Codex', kind: 'agent', style: 'openai', url: '', site: 'https://developers.openai.com/codex', about: 'Uses the program as you installed it and signed in to it.', agent: 'codex' },
	{ id: 'gemini-cli', name: 'Gemini CLI', kind: 'agent', style: 'openai', url: '', site: 'https://geminicli.com', about: 'Uses the program as you installed it and signed in to it.', agent: 'gemini' },
	{ id: 'custom', name: 'Other', kind: 'local', style: 'openai', url: '', about: 'Any server that answers as OpenAI or Anthropic does. Give its address, or only its port.' }
];

export const templateOf = (id: string): Template => TEMPLATES.find((t) => t.id === id) ?? TEMPLATES.at(-1)!;

/** A connection as the person set it up. A key is not here: it is in the credential store. */
export interface Connection {
	id: string;
	template: string;
	name: string;
	style: Style;
	url: string;
	model: string;
	/** The most the model can write in one answer, where the service tells. */
	most?: number;
	/** Where the program is. */
	path?: string;
	hasKey?: boolean;
}

/** `11434`, `localhost:1234`, `192.168.1.5:8080/v1` or a whole address, as the address requests go to. */
export function readAddress(text: string, style: Style = 'openai'): string | undefined {
	let value = text.trim().replace(/\/+$/, '');
	if (!value) return undefined;
	if (/^:?\d{1,5}$/.test(value)) value = `http://localhost:${value.replace(':', '')}`;
	else if (!/^https?:\/\//i.test(value)) {
		if (/^[a-z][a-z\d+.-]*:\/\//i.test(value)) return undefined;
		value = `${isNear(value) ? 'http' : 'https'}://${value}`;
	}
	if (!URL.canParse(value)) return undefined;
	const url = new URL(value);
	if (url.username || url.password || !url.hostname || url.search || url.hash) return undefined;
	// Pasted with the last part: that is added to each request.
	const path = url.pathname.replace(/\/(chat\/completions|messages|models)$/, '').replace(/\/+$/, '');
	return `${url.origin}${path || (style === 'openai' || style === 'anthropic' ? '/v1' : '')}`;
}

/** On this computer, or in the home network. */
function isNear(address: string): boolean {
	const host = address.split('/')[0]!.replace(/:\d+$/, '').toLowerCase();
	return host === 'localhost' || host === '[::1]' || /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\.[\d.]+$/.test(host) || (!host.includes('.') && !host.startsWith('[')) || host.endsWith('.local');
}

export type Reach = 'computer' | 'network' | 'internet' | 'program';

/** How far what is asked travels, to say so. */
export function reachOf(connection: Pick<Connection, 'template' | 'url'> & { model?: string }): Reach {
	if (templateOf(connection.template).kind === 'agent') return 'program';
	if (!URL.canParse(connection.url)) return 'internet';
	const { hostname, protocol } = new URL(connection.url);
	// Ollama passes these on to its own service.
	if (/[:-]cloud$/i.test(connection.model ?? '')) return 'internet';
	if (['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return 'computer';
	return isNear(hostname) && protocol === 'http:' ? 'network' : 'internet';
}
