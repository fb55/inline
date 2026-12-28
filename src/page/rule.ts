import type { Piece } from "./output.js";
import type { Page } from "./page.js";
import type { Tag } from "./tag.js";

/**
 * Writes an element's start tag and its text, or leaves them. `null` removes
 * the element.
 */
export type ContentRule = (text: string) => Piece | null | undefined;

/**
 * Looks at a start tag, and sets new values for its attributes. To write more
 * than the tag, it returns what to write in its place, or how to write it
 * together with the text of the element.
 */
export type Rule = (tag: Tag, page: Page) => ContentRule | Piece | undefined;
