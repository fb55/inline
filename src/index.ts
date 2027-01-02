import { cleanAddress } from "./load/address.js";
import { Loader } from "./load/loader.js";
import type { InlineOptions, LoadFailure, PageOptions } from "./options.js";
import { Inliner } from "./page/inliner.js";

export type {
    InlineOptions,
    LoadFailure,
    PageOptions,
    ResourceKind,
    ResourceUse,
} from "./options.js";

/**
 * What {@link inline} returns.
 */
export interface InlineResult {
    /** The page. Write it as UTF-8. */
    html: string;
    /** What could not be loaded, and is still a link in the page. */
    failures: LoadFailure[];
    /** The text of each removed content security policy, in document order. */
    removedPolicies: string[];
}

/**
 * Turn a page into one HTML file with everything it loads inside.
 *
 * @param address - The address of the page. Relative addresses in the page
 *   resolve against it.
 * @param options - What to inline, and how to load it.
 * @returns The page, and lists of what could not be loaded and of the policies
 *   that were removed.
 */
export async function inline(
    address: URL | string,
    options: PageOptions = {},
): Promise<InlineResult> {
    const url = new URL(address);
    let base = cleanAddress(url);
    const loader = new Loader(url, options);
    try {
        let { charset, html } = options;
        if (html === undefined) {
            const page = await loader.loadPage(url);
            if (!["", "text/html"].includes(page.essence)) {
                throw new TypeError(
                    `${page.address.href} is ${page.essence}, not HTML`,
                );
            }
            charset ??= page.charset;
            html = page.body;
            base = page.address;
        }
        const inliner = new Inliner(base, loader, {
            ...options,
            ...(charset !== undefined && { charset }),
            declareCharset: typeof html !== "string",
        });
        inliner.write(html);
        inliner.end();
        let result = "";
        for await (const text of inliner.read()) result += text;
        return {
            failures: loader.failures,
            html: result,
            removedPolicies: inliner.removedPolicies,
        };
    } finally {
        loader.close();
    }
}

/**
 * Turns a page into one HTML file while it arrives. Takes bytes or strings,
 * and writes UTF-8.
 */
export class InlineStream extends TransformStream<
    Uint8Array | string,
    Uint8Array
> {
    /** What could not be loaded so far, and is still a link in the page. */
    readonly failures: LoadFailure[];
    /**
     * The text of each content security policy that was removed so far. All are
     * here once the stream ends.
     */
    readonly removedPolicies: string[];

    /**
     * @param address - The address of the page. Relative addresses in the page
     *   resolve against it.
     * @param options - What to inline, and how to load it.
     */
    constructor(address: URL | string, options: InlineOptions = {}) {
        const url = new URL(address);
        const loader = new Loader(url, options);
        const inliner = new Inliner(cleanAddress(url), loader, {
            ...options,
            declareCharset: true,
        });
        const encoder = new TextEncoder();
        let sending = Promise.resolve();

        /**
         * Pass on the result of what was read, after what came before. If that
         * fails, nothing else has to be loaded.
         *
         * @param previous - Settles once the text before is passed on.
         * @param controller - Takes the bytes.
         */
        async function send(
            previous: Promise<void>,
            controller: TransformStreamDefaultController<Uint8Array>,
        ): Promise<void> {
            await previous;
            try {
                for await (const text of inliner.read()) {
                    controller.enqueue(encoder.encode(text));
                }
            } catch (error) {
                loader.close();
                controller.error(error);
            }
        }

        super({
            cancel() {
                loader.close();
            },
            flush(controller) {
                inliner.end();
                return send(sending, controller);
            },
            transform(chunk, controller) {
                inliner.write(chunk);
                // Not awaited, so that what follows can start to load.
                sending = send(sending, controller);
            },
        });
        this.failures = loader.failures;
        this.removedPolicies = inliner.removedPolicies;
    }
}
