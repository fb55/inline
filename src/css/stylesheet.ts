import { textToDataUrl } from "../encode/data-url.js";
import { decodeText, findEncoding } from "../encode/decode.js";
import type { Resource } from "../load/resource.js";
import type { Page } from "../page/page.js";
import type { PendingValue } from "../page/tag.js";
import { type Reference, findReferences } from "./references.js";
import { printString } from "./tokens.js";

/** How deep stylesheets may import each other. A server can make up more. */
const MAX_DEPTH = 32;

/**
 * Where a stylesheet comes from.
 */
export interface StylesheetContext {
    page: Page;
    /** What its addresses resolve against. */
    base: URL;
    /** The encoding, which the stylesheets it imports inherit. */
    encoding: string;
    /** How many stylesheets are around it. */
    depth: number;
    /** Whether the result is no longer at `base`, so links need a full address. */
    isMoved: boolean;
}

/**
 * Check that a response can be a stylesheet.
 *
 * @param stylesheet - The response.
 */
export function checkStylesheet({ essence }: Resource): void {
    if (essence !== "" && essence !== "text/css") {
        throw new TypeError(`The type of the stylesheet is ${essence}`);
    }
}

/**
 * Find the charset of a stylesheet: that of the server, or else `@charset`.
 *
 * @param stylesheet - The stylesheet.
 * @returns The charset, if there is one.
 */
function readCharset({ body, charset }: Resource): string | undefined {
    if (charset !== undefined) return charset;
    // Enough for `@charset` with the longest name of an encoding.
    const start = Buffer.from(body.subarray(0, 128)).toString("latin1");
    const label = /^@charset "(?<label>[^"]*)";/u.exec(start)?.groups?.[
        "label"
    ];
    // The declaration is readable, so it is not UTF-16.
    return label?.toLowerCase().startsWith("utf-16") === true ? "utf-8" : label;
}

/**
 * A stylesheet on its way.
 */
export interface StylesheetLoading {
    /** Resolves to `undefined` if the stylesheet could not be loaded. */
    ready: Promise<Stylesheet | undefined>;
    /** The same as for any resource. */
    take: (size?: number) => Stylesheet | undefined;
}

/** An address, and what comes in its place. */
interface Part {
    reference: Reference;
    /** The full address, if the one in the text no longer works. */
    link: URL | undefined;
    file: PendingValue | undefined;
    imported: StylesheetLoading | undefined;
}

/**
 * A stylesheet, and everything it loads.
 */
export class Stylesheet {
    readonly text: string;
    readonly #page: Page;
    readonly #parts: Part[];

    /**
     * @param text - The stylesheet, or the declarations of a `style` attribute.
     * @param context - Where it comes from.
     * @param isDeclarations - Whether it is the latter.
     */
    constructor(
        text: string,
        context: StylesheetContext,
        isDeclarations = false,
    ) {
        this.text = text;
        this.#page = context.page;
        let font: PendingValue | undefined;
        this.#parts = findReferences(text, isDeclarations)
            .map((reference) => {
                const part = startPart(reference, context, font);
                // Some browsers skip any other font, and need one after it.
                if (reference.isCommon) font = part.file;
                return part;
            })
            .filter(
                ({ file, imported, link }) =>
                    (file ?? imported ?? link) !== undefined,
            );
    }

    /**
     * Whether the text stays as it is.
     *
     * @returns Whether there is nothing to load or change.
     */
    get isPlain(): boolean {
        return this.#parts.length === 0;
    }

    /**
     * Wait for everything the stylesheet loads, however deep.
     *
     * @param seen - The stylesheets that something waits for already.
     */
    async wait(seen: Set<Stylesheet> = new Set()): Promise<void> {
        if (seen.has(this)) return;
        seen.add(this);
        await Promise.all(
            this.#parts.map(async ({ file, imported }) => {
                await file?.ready;
                const stylesheet = await imported?.ready;
                await stylesheet?.wait(seen);
            }),
        );
    }

    /**
     * Write the stylesheet with everything inside.
     *
     * @param parents - The stylesheets around it.
     * @param isData - Whether it becomes a `data:` address, where relative
     *   links do not work.
     * @returns The text.
     */
    render(
        parents: readonly Stylesheet[] = [],
        isData: boolean = parents.length > 0,
    ): string {
        const path = [...parents, this];
        let result = "";
        let position = 0;
        for (const { file, imported, link, reference } of this.#parts) {
            const { end, isString, start } = reference;
            const address =
                file?.render() ??
                (imported && Stylesheet.#renderImport(imported, path)) ??
                (link &&
                    (isData
                        ? link.href
                        : this.#page.link(link, reference.address)));
            if (address !== undefined) {
                const string = printString(address);
                result += this.text.slice(position, start);
                result += isString ? string : `url(${string})`;
                position = end;
            }
        }
        return result + this.text.slice(position);
    }

    static #renderImport(
        imported: StylesheetLoading,
        path: readonly Stylesheet[],
    ): string | undefined {
        const stylesheet = imported.take(0);
        if (!stylesheet) return undefined;
        // Browsers skip a stylesheet inside itself.
        const text = path.includes(stylesheet) ? "" : stylesheet.render(path);
        // What is inside is written once more for each stylesheet around it.
        if (text !== "" && !imported.take(Buffer.byteLength(text))) {
            return undefined;
        }
        return textToDataUrl("text/css", text);
    }
}

/**
 * Load a font if no common one before it can be loaded.
 *
 * @param previous - The last common font before it.
 * @param load - Starts to load it.
 * @returns The new address, if it is needed.
 */
function loadFallback(
    previous: PendingValue,
    load: () => PendingValue,
): PendingValue {
    let file: PendingValue | undefined;

    /**
     * Wait for the first font that can be loaded.
     *
     * @returns The font, or `undefined` if there is none so far.
     */
    async function wait(): Promise<unknown> {
        const font = await previous.ready;
        if (font !== undefined) return font;
        file = load();
        return file.ready;
    }

    return { ready: wait(), render: () => file?.render() };
}

/**
 * Start to load what an address in a stylesheet names.
 *
 * @param reference - The address.
 * @param context - Where the stylesheet comes from.
 * @param previous - The file of the last common font, if that is loaded.
 * @returns The address, and what comes in its place.
 */
function startPart(
    reference: Reference,
    context: StylesheetContext,
    previous: PendingValue | undefined,
): Part {
    const { address: value, isFallback, isSpare, kind } = reference;
    const { base, isMoved, page } = context;
    const full = isMoved ? URL.parse(value, base) : null;
    // A full address only changes if it names a part of the page.
    const link =
        full && (page.isPart(full) || !URL.canParse(value)) ? full : undefined;
    // Without a new link, only a file that could be loaded changes the text.
    if (link) page.changesText = true;
    const part: Part = {
        file: undefined,
        imported: undefined,
        link,
        reference,
    };
    const address = isSpare ? undefined : page.resolve(value, kind, base);
    if (address && kind === "style") {
        part.imported =
            context.depth < MAX_DEPTH
                ? loadStylesheet(address, context)
                : refuseStylesheet(address, page);
    } else if (address && (kind === "font" || kind === "image")) {
        if (!isFallback) {
            part.file = page.loadAsUrl(address, kind);
        } else if (previous) {
            part.file = loadFallback(previous, () =>
                page.loadAsUrl(address, kind),
            );
            page.loader.expect(part.file.ready);
        }
    }
    return part;
}

/**
 * Leave a stylesheet that is too deep.
 *
 * @param address - The address.
 * @param page - The page.
 * @returns A stylesheet that never arrives.
 */
function refuseStylesheet(address: URL, page: Page): StylesheetLoading {
    return {
        ready: Promise.resolve(undefined),
        take() {
            const error = new RangeError(
                `More than ${MAX_DEPTH} stylesheets import each other`,
            );
            page.loader.fail(address, "style", error);
            return undefined;
        },
    };
}

/**
 * Load a stylesheet.
 *
 * @param address - The address.
 * @param context - What loads it.
 * @param check - Throws if the response is no good.
 * @returns The stylesheet, on its way.
 */
export function loadStylesheet(
    address: URL,
    {
        depth,
        encoding: fallback,
        page,
    }: Pick<StylesheetContext, "depth" | "encoding" | "page">,
    check: (resource: Resource) => void = checkStylesheet,
): StylesheetLoading {
    const loading = page.loader.load(address, "style", check);
    let stylesheet: Stylesheet | undefined;

    /**
     * Read the stylesheet, or find it if something else read it before.
     *
     * @returns The stylesheet, if it could be loaded.
     */
    async function read(): Promise<Stylesheet | undefined> {
        const resource = await loading.ready;
        if (!resource) return undefined;
        const encoding = findEncoding(
            resource.body,
            readCharset(resource),
            fallback,
        );
        const key = `${encoding} ${address.href.replace(/#.*/u, "")}`;
        stylesheet = page.stylesheets.get(key);
        if (!stylesheet) {
            stylesheet = new Stylesheet(
                decodeText(resource.body, encoding, "utf-8"),
                {
                    base: resource.address,
                    depth: depth + 1,
                    encoding,
                    isMoved: true,
                    page,
                },
            );
            page.stylesheets.set(key, stylesheet);
        }
        return stylesheet;
    }

    return { ready: read(), take: (size) => loading.take(size) && stylesheet };
}
