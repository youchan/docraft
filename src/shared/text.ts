/** Text as the editor holds it: every line break is `\n`. */
export const normalizeEol = (text: string): string => text.replace(/\r\n?/g, '\n')

/** True when two texts differ in nothing but their line endings. */
export const sameText = (a: string, b: string): boolean => a === b || normalizeEol(a) === normalizeEol(b)
