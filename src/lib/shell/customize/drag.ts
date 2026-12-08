/** Data type used for dragging customizable items between zones. */
export const ITEM_MIME = 'application/x-creacore-item';

export interface DraggedItem {
	id: string;
	group: string;
}

let current: DraggedItem | undefined;

/**
 * The item being dragged. `dataTransfer` contents are not readable during
 * `dragover`, so the source is also kept here to validate drop targets.
 */
export const dragState = {
	get current() {
		return current;
	},
	start(item: DraggedItem) {
		current = item;
	},
	end() {
		current = undefined;
	}
};
