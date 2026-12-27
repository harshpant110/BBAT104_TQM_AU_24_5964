/** Whether an answer that was read from these tables can be old after a change to those. When either is not known, it can. */
export const isTouched = (read: string[] | undefined, changed: string[]) => !read || changed.includes("*") || read.some((table) => changed.includes(table));
