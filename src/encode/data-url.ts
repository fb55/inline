/**
 * Characters that cannot stand for themselves: the address ends at `#`, the
 * parser drops line breaks and tabs, and `"` and `\` would need escapes in the
 * HTML and CSS around the address. Spaces are only lost at the end.
 */
// oxlint-disable-next-line no-control-regex -- The parser drops or encodes control characters.
const UNSAFE = /[\u0000-\u001F\u007F"#%\\]| $/gu;

/**
 * Write a character as `%XX`.
 *
 * @param character - An ASCII character.
 * @returns The escape.
 */
function percentEncode(character: string): string {
    const code = character.codePointAt(0)?.toString(16).toUpperCase();
    return `%${code?.padStart(2, "0")}`;
}

/**
 * Read bytes as UTF-8.
 *
 * @param body - The bytes.
 * @returns The text, or `undefined` if they are something else.
 */
function readUtf8(body: Uint8Array): string | undefined {
    try {
        return new TextDecoder("utf-8", {
            fatal: true,
            ignoreBOM: true,
        }).decode(body);
    } catch {
        return undefined;
    }
}

/**
 * Write a resource as a `data:` address, in the shorter of the two encodings.
 * The result needs no escapes in a CSS string; in an HTML attribute only `&`
 * does.
 *
 * @param type - The media type, with its parameters.
 * @param content - The bytes, or text to encode as UTF-8.
 * @returns The address.
 */
export function toDataUrl(type: string, content: Uint8Array | string): string {
    const body =
        typeof content === "string"
            ? Buffer.from(content)
            : Buffer.from(content.buffer, content.byteOffset, content.length);
    const text = typeof content === "string" ? content : readUtf8(body);
    if (text !== undefined) {
        const escapes = text.match(UNSAFE)?.length ?? 0;
        const base64Length = ";base64".length + Math.ceil(body.length / 3) * 4;
        if (body.length + escapes * 2 <= base64Length) {
            return `data:${type},${text.replaceAll(UNSAFE, percentEncode)}`;
        }
    }
    return `data:${type};base64,${body.toString("base64")}`;
}

/**
 * Write text as a `data:` address.
 *
 * @param essence - The media type, without a charset.
 * @param text - The text.
 * @returns The address.
 */
export function textToDataUrl(essence: string, text: string): string {
    // Without a charset, a browser may take the encoding of the page.
    const charset = /[^\p{ASCII}]/u.test(text) ? ";charset=utf-8" : "";
    return toDataUrl(essence + charset, text);
}
