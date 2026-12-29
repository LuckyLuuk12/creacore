/** Sentences for the model that are not from a tool. Like all it reads, they stay English (scripts/i18n/transform.ts). */
export const INTERRUPTED = 'This was interrupted. It may or may not have been done.';
export const LAST_STEP = 'This was the last step for now. Tell the person what is done and what is left.';
export const PICTURES = 'The pictures of the tool results:';
export const GO_ON = 'Go on.';
export const used = (name: string, input: string) => `You used ${name}: ${input}`;
