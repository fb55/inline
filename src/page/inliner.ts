import { PageDecoder } from "../encode/decode.js";
import type { Loader } from "../load/loader.js";
import type { InlineOptions } from "../options.js";
import { Page } from "./page.js";
import { PageRewriter } from "./rewriter.js";

/** The caller's options, and one that depends on the input. */
interface InlinerOptions extends InlineOptions {
    /** Add a `<meta charset>` if the page has none. */
    declareCharset: boolean;
}

/**
 * Reads a page part by part, and writes the result.
 */
export class Inliner {
    /** The text of each content security policy that was removed so far. */
    readonly removedPolicies: string[];
    readonly #decoder: PageDecoder;
    readonly #page: Page;
    readonly #rewriter: PageRewriter;
    readonly #signal: AbortSignal | undefined;
    /** The first half of a character that a chunk ends with. */
    #half = "";

    /**
     * @param address - The address of the page.
     * @param loader - Loads the resources.
     * @param options - What to inline.
     */
    constructor(address: URL, loader: Loader, options: InlinerOptions) {
        this.#decoder = new PageDecoder(options.charset);
        this.#page = new Page(address, loader, options);
        this.removedPolicies = this.#page.removedPolicies;
        this.#rewriter = new PageRewriter(this.#page, options.declareCharset);
        this.#signal = options.signal;
    }

    /**
     * Read a part of the page.
     *
     * @param chunk - The part.
     */
    write(chunk: Uint8Array | string): void {
        const text = this.#useEncoding(this.#decoder.write(chunk));
        this.#rewriter.write(this.#joinCharacters(text));
    }

    /** Read what is left. */
    end(): void {
        const text = this.#useEncoding(this.#decoder.end());
        this.#rewriter.write(this.#half + text);
        this.#rewriter.end();
    }

    /**
     * Take the result of what was read, waiting for resources on the way.
     *
     * @yields The text.
     */
    async *read(): AsyncGenerator<string, void, undefined> {
        this.#signal?.throwIfAborted();
        for await (const text of this.#rewriter.output.read()) {
            // Loading ends early when it is aborted.
            this.#signal?.throwIfAborted();
            yield text;
        }
    }

    /**
     * Keep the first half of a character until the second one is there. Alone,
     * neither can be written as UTF-8.
     *
     * @param chunk - A part of the page.
     * @returns The text up to its last whole character.
     */
    #joinCharacters(chunk: string): string {
        const text = this.#half + chunk;
        this.#half = /[\uD800-\uDBFF]/u.exec(text.slice(-1))?.[0] ?? "";
        return text.slice(0, text.length - this.#half.length);
    }

    #useEncoding(text: string): string {
        this.#page.encoding = this.#decoder.encoding ?? "utf-8";
        return text;
    }
}
