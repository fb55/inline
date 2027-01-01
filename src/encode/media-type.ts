import { MIMEType } from "node:util";

/**
 * A `Content-Type`, reduced to what inline needs.
 */
export interface MediaType {
    /** Such as `text/css`; empty if it is not known. */
    essence: string;
    charset: string | undefined;
    /** Whether a server did not send a type that can be read. */
    isMissing: boolean;
}

/** The types of files a page can use, by extension. */
const extensions: ReadonlyMap<string, string> = new Map([
    [".apng", "image/apng"],
    [".avif", "image/avif"],
    [".bmp", "image/bmp"],
    [".css", "text/css"],
    [".flac", "audio/flac"],
    [".gif", "image/gif"],
    [".htm", "text/html"],
    [".html", "text/html"],
    [".ico", "image/x-icon"],
    [".jpeg", "image/jpeg"],
    [".jpg", "image/jpeg"],
    [".js", "text/javascript"],
    [".jxl", "image/jxl"],
    [".m3u8", "application/vnd.apple.mpegurl"],
    [".m4a", "audio/mp4"],
    [".m4v", "video/mp4"],
    [".mjs", "text/javascript"],
    [".mov", "video/quicktime"],
    [".mp3", "audio/mpeg"],
    [".mp4", "video/mp4"],
    [".oga", "audio/ogg"],
    [".ogg", "audio/ogg"],
    [".ogv", "video/ogg"],
    [".opus", "audio/ogg"],
    [".otf", "font/otf"],
    [".png", "image/png"],
    [".svg", "image/svg+xml"],
    [".ttf", "font/ttf"],
    [".vtt", "text/vtt"],
    [".wav", "audio/wav"],
    [".weba", "audio/webm"],
    [".webm", "video/webm"],
    [".webp", "image/webp"],
    [".woff", "font/woff"],
    [".woff2", "font/woff2"],
    [".xhtml", "application/xhtml+xml"],
]);

/**
 * Find the type of a file by its extension.
 *
 * @param address - The address of the file.
 * @returns The type, or an empty string.
 */
function typeByExtension(address: URL): string {
    const extension = /\.\w+$/u.exec(address.pathname)?.[0] ?? "";
    return extensions.get(extension.toLowerCase()) ?? "";
}

/**
 * Read a `Content-Type` header.
 *
 * @param header - The header; empty if a server sent none, and `undefined` if
 *   the source has no types, as with files.
 * @param address - The address, whose extension tells the type otherwise.
 * @returns The type. Its essence is empty if nothing tells it.
 */
export function parseMediaType(
    header: string | undefined,
    address: URL,
): MediaType {
    try {
        // Two headers can arrive as one. Browsers go by the last. A list of
        // codecs can have a comma too.
        const last = header?.split(/,(?=[^,;="]*\/)/u).at(-1) ?? "";
        // Each use repeats the type. No real one is this long.
        const { essence, params } = new MIMEType(last.slice(0, 200));
        return {
            charset: params.get("charset") ?? undefined,
            essence,
            isMissing: false,
        };
    } catch {
        // Browsers ignore a wrong header too.
        return {
            charset: undefined,
            essence: typeByExtension(address),
            isMissing: header !== undefined,
        };
    }
}

/**
 * Write a type for a `data:` address.
 *
 * @param type - The type.
 * @returns The type, with its charset if it has one.
 */
export function printMediaType({ charset, essence }: MediaType): string {
    const parameter = charset === undefined ? "" : `;charset=${charset}`;
    return (essence || "application/octet-stream") + parameter;
}

/**
 * Tell if a browser runs a type as JavaScript.
 *
 * @param essence - The type, without parameters.
 * @returns Whether it is one of the types of JavaScript.
 */
export function isJavaScript(essence: string): boolean {
    return /^(?:application|text)\/(?:x-)?(?:java|ecma)script$|^text\/(?:javascript1\.[0-5]|jscript|livescript)$/u.test(
        essence,
    );
}
