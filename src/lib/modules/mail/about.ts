import type { ModuleDefinition } from '#lib/app/module.ts';

export const mailModule: ModuleDefinition = {
	id: 'mail',
	name: 'Mail Messages',
	category: 'Editors',
	description: 'Shows saved messages (.eml) with the files in them. Pictures from the internet stay out until you ask for them, as they tell the sender that you read it.',
	enabledByDefault: false,
	suggestFor: { files: ['eml'] },
	load: async () => (await import('./index')).mailParts
};
