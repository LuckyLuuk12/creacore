import type { DockviewOptions } from 'dockview-core';
import { t } from '#lib/i18n/index.ts';

const SIDES: Record<string, string> = { left: t('left of'), right: t('right of'), top: t('above'), bottom: t('below'), center: t('together with') };
const side = (position: string) => SIDES[position] ?? position;

/** What screen readers hear about tabs and panels. */
export const dockMessages: DockviewOptions['messages'] = {
	panelOpened: (title) => t(`${title} opened`),
	panelClosed: (title) => t(`${title} closed`),
	groupMaximized: (title) => t(`${title} maximized`),
	groupRestored: (title) => t(`${title} restored`),
	groupFloated: (title) => t(`${title} floats`),
	groupDocked: (title) => t(`${title} docked`),
	groupPoppedOut: (title) => t(`${title} opened in a new window`),
	closeTab: (title) => t(`Close ${title}`),
	closeTabPlain: () => t('Close'),
	movePickTarget: (source, target, current, total) => t(`Moving ${source}. Target ${target}, ${current} of ${total}. Enter to choose where, Escape to cancel.`),
	movePickEdge: (position, target) => t(`${side(position)} ${target}. Arrows to change, Enter to confirm, Escape to go back.`),
	moveCommitted: (source, target, position) => t(`${source} is now ${side(position)} ${target}.`),
	moveCancelled: () => t('Move cancelled.'),
	moveNotAllowed: () => t('That move is not allowed.'),
	moveFloated: (source) => t(`${source} floats`)
};
