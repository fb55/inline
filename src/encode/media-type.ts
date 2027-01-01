import { MIMEType } from "node:util";

/**
 * A `Content-Type`, reduced to what inline needs.
 */
export interface MediaType {
    /** Such as `text/css`; empty if it is not known. */
    essence: string;
    charset: string | undefined;
}

/** The types of files a page can use, by extension. */
const extensions: ReadonlyMap<string, string> = new Map([
    [".apng", "image/apng"],
    [".avif", "image/avif"],
    [".bmp", "image/bmp"],
    [".css", "text/css"],
    [".gif", "image/gif"],
    [".htm", "text/html"],
    [".html", "text/html"],
    [".ico", "image/x-icon"],
    [".jpeg", "image/jpeg"],
    [".jpg", "image/jpeg"],
    [".js", "text/javascript"],
    [".mjs", "text/javascript"],
    [".otf", "font/otf"],
    [".png", "image/png"],
    [".svg", "image/svg+xml"],
    [".ttf", "font/ttf"],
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
 * @param header - The header, if there is one.
 * @param address - The address, whose extension tells the type otherwise.
 * @returns The type. Its essence is empty if nothing tells it.
 */
export function parseMediaType(
    header: string | null | undefined,
    address: URL,
): MediaType {
    try {
        // Each use repeats the type. No real one is this long.
        const { essence, params } = new MIMEType(header?.slice(0, 200) ?? "");
        return { charset: params.get("charset") ?? undefined, essence };
    } catch {
        // Browsers ignore a wrong header too.
        return { charset: undefined, essence: typeByExtension(address) };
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
