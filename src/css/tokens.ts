/** Text that can name an address. Everything else needs no closer look. */
export const MAY_REFER: RegExp = /url|import|image-set|\\/iu;

/**
 * Write text as a CSS string. Works inside a `<style>` element too.
 *
 * @param text - The text, without line breaks.
 * @returns The string, with its quotes.
 */
export function printString(text: string): string {
    const escaped = text
        .replaceAll(/["\\]/gu, String.raw`\$&`)
        // oxlint-disable-next-line require-unicode-regexp -- With `u`, `i` would also match `ſtyle`.
        .replaceAll(/<(?=\/style)/gi, "%3C");
    return `"${escaped}"`;
}
