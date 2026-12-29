/** A regular expression source that matches `text` as it is written (outside [ ]). */
export const escapeRegExp = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
