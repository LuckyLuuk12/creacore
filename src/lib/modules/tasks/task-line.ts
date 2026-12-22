/** Changes to one task line of a note; everything else on the line stays. */

const HEAD = /^((?:\s|>)*(?:[-*+]|\d+[.)])\s+\[)(.)(\]\s+)(.*)$/;
const DUE = /\s*(?:(?:📅|🗓️?)\s*\d{4}-\d{2}-\d{2}|\bdue::?\s*\d{4}-\d{2}-\d{2}|\[due::\s*\d{4}-\d{2}-\d{2}\])/u;

export const setStatus = (line: string, status: string) => line.replace(HEAD, (_, a: string, _s: string, b: string, rest: string) => a + status + b + rest);

export function setDue(line: string, due: string | undefined): string {
	const old = DUE.exec(line);
	if (!old) return due ? `${line.trimEnd()} 📅 ${due}` : line;
	// The same way of writing it as before.
	return line.replace(DUE, due ? old[0].replace(/\d{4}-\d{2}-\d{2}/, due) : '');
}

export type DueGroup = 'Late' | 'Today' | 'This week' | 'Later' | 'No date';
export function dueGroup(due: string | undefined, today: string): DueGroup {
	if (!due) return 'No date';
	if (due < today) return 'Late';
	if (due === today) return 'Today';
	const days = (Date.parse(due) - Date.parse(today)) / 86_400_000;
	return days < 7 ? 'This week' : 'Later';
}
