import type { Stylesheet } from "../css/stylesheet.js";
import { toDataUrl } from "../encode/data-url.js";
import { printMediaType } from "../encode/media-type.js";
import type { Loader } from "../load/loader.js";
import type { Resource } from "../load/resource.js";
import type { InlineOptions, ResourceKind } from "../options.js";
import type { Piece } from "./output.js";
import type { PendingValue, Tag } from "./tag.js";

// oxlint-disable-next-line no-script-url -- Listed so that nothing loads it.
const JAVASCRIPT = "javascript:";

/** Schemes with nothing to load, or nothing that can be loaded again. */
const LOCAL = new Set(["about:", "blob:", "data:", JAVASCRIPT]);

/**
 * Check that a response can be an image, a font or a video.
 *
 * @param file - The response.
 */
function checkMedia({ address, essence }: Resource): void {
    if (essence === "text/html") {
        throw new TypeError(`The type of the file is ${essence}`);
    }
    if (essence.endsWith("mpegurl") || /\.m3u8?$/iu.test(address.pathname)) {
        throw new TypeError("A playlist only finds its files from its address");
    }
}

/**
 * What the rules for elements know about the page.
 */
export class Page {
    readonly loader: Loader;
    /** The encoding of the page, which its scripts and stylesheets inherit. */
    encoding = "utf-8";
    /** How many `<template>` elements are open. */
    templates = 0;
    /** All stylesheets so far, by encoding and address. */
    readonly stylesheets: Map<string, Stylesheet> = new Map();
    /** Keep every image of a `srcset`, not just the largest. */
    readonly keepsAllSizes: boolean;
    /**
     * The open elements. For a `<picture>`, whether every browser has found
     * its image.
     */
    readonly parents: ({ isDecided: boolean } | undefined)[] = [];
    readonly #address: URL;
    /** The address of the first `<base>`. */
    #base: URL | undefined;
    readonly #kinds: ReadonlySet<ResourceKind>;

    /**
     * @param address - The address of the page.
     * @param loader - Loads the resources.
     * @param options - What to inline.
     */
    constructor(
        address: URL,
        loader: Loader,
        {
            kinds = ["font", "image", "script", "style"],
            srcset,
        }: Pick<InlineOptions, "kinds" | "srcset">,
    ) {
        this.#address = address;
        this.loader = loader;
        this.#kinds = new Set(kinds);
        this.keepsAllSizes = srcset === "all";
    }

    /**
     * Change what relative addresses resolve against.
     *
     * @param href - The address from a `<base>`.
     */
    setBase(href: string): void {
        // A wrong address in the first one counts too.
        this.#base ??= URL.parse(href, this.#address) ?? this.#address;
    }

    /**
     * What relative addresses in the page resolve against.
     *
     * @returns The address of the first `<base>`, or of the page.
     */
    get base(): URL {
        return this.#base ?? this.#address;
    }

    /**
     * Tell if a kind of resource goes into the page.
     *
     * @param kind - The kind.
     * @returns Whether it does.
     */
    inlines(kind: ResourceKind): boolean {
        return this.#kinds.has(kind);
    }

    /**
     * Find the resource an address names.
     *
     * @param value - The address, as it is written.
     * @param kind - What the page uses it for.
     * @param base - What it resolves against, if not the base of the page.
     * @returns The address, or `undefined` if there is nothing to inline.
     */
    resolve(
        value: string | undefined,
        kind: ResourceKind,
        base: URL = this.base,
    ): URL | undefined {
        if (!this.inlines(kind) || value === undefined) return undefined;
        // A lone `#` is a placeholder, whatever the `<base>` is.
        const address = ["", "#"].includes(value.trim())
            ? null
            : URL.parse(value, base);
        // Other fragments are parts of the page, unless the `<base>` is a file.
        const isPart =
            /^\s*#/u.test(value) &&
            address?.href.replace(/#.*/u, "") === this.#address.href;
        return address === null || isPart || LOCAL.has(address.protocol)
            ? undefined
            : address;
    }

    /**
     * Load a resource that needs no changes, as a `data:` address.
     *
     * @param address - Where it is.
     * @param kind - What the page uses it for.
     * @returns The new address, once it is loaded.
     */
    loadAsUrl(
        address: URL,
        kind: Exclude<ResourceKind, "script" | "style">,
    ): PendingValue {
        const loading = this.loader.load(address, kind, checkMedia);
        return {
            ready: loading.ready,
            render() {
                const file = loading.take();
                if (!file) return undefined;
                // It can name a part of an SVG image or a video.
                const hasParts =
                    kind === "media" || file.essence === "image/svg+xml";
                return (
                    toDataUrl(printMediaType(file), file.body) +
                    (hasParts ? address.hash : "")
                );
            },
        };
    }
}

/** Writes an element's start tag and its text, or leaves them. */
export type ContentRule = (text: string) => Piece | undefined;

/**
 * Looks at a start tag, and sets new values for its attributes. To write more
 * than the tag, it returns what to write in its place, or how to write it
 * together with the text of the element.
 */
export type Rule = (tag: Tag, page: Page) => ContentRule | Piece | undefined;
