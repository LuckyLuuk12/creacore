import type { FontFamily, TextAlign } from './objects';

export type PdfTool = 'select' | 'text' | 'edittext' | 'ink' | 'highlight' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'whiteout' | 'textfield' | 'checkbox';

/** Settings new objects start with; changing one while an object is selected changes that object too. */
export interface PdfToolSettings {
	tool: PdfTool;
	color: string;
	fill: string;
	strokeWidth: number;
	highlightColor: string;
	highlightWidth: number;
	font: FontFamily;
	size: number;
	bold: boolean;
	italic: boolean;
	align: TextAlign;
	opacity: number;
}

/** Tools that drag out a box. */
export const BOX_TOOLS = new Set<PdfTool>(['text', 'rect', 'ellipse', 'whiteout', 'textfield', 'checkbox']);

/** The editor's tool settings, shared by all PDF tabs while the app runs. */
export const pdfTools = $state<PdfToolSettings>({
	tool: 'select',
	color: '#1f2937',
	fill: '',
	strokeWidth: 2,
	highlightColor: '#ffe14d',
	highlightWidth: 14,
	font: 'helvetica',
	size: 14,
	bold: false,
	italic: false,
	align: 'left',
	opacity: 1
});

/** Which object is selected, and which text box is being typed in, per document. */
export class PdfSelection {
	id = $state<string | undefined>(undefined);
	editing = $state<string | undefined>(undefined);
}
