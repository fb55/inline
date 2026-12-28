import { posix } from "node:path";

import type { Stylesheet } from "../css/stylesheet.js";
import { toDataUrl } from "../encode/data-url.js";
import { printMediaType } from "../encode/media-type.js";
import type { Loader } from "../load/loader.js";
import type { Resource } from "../load/resource.js";
import type { InlineOptions, ResourceKind } from "../options.js";
import { Modules } from "../script/modules.js";
import type { Piece } from "./output.js";
import type { PendingValue, Tag } from "./tag.js";

// oxlint-disable-next-line no-script-url -- Listed so that nothing loads it.
const JAVASCRIPT = "javascript:";

const { dirname, relative } = posix;

/** Schemes with nothing to load, or nothing that can be loaded again. */
const LOCAL = new Set(["about:", "blob:", "data:", JAVASCRIPT]);

/**
 * Check that a response can be an image, a font or a video.
 *
 * @param file - The response.
 */
function checkMedia({ essence }: Resource): void {
    if (essence === "text/html") {
        throw new TypeError(`The type of the file is ${essence}`);
    }
}

/**
 * What the rules for elements know about the page.
 */
export class Page {
    readonly loader: Loader;
    /** The encoding of the page, which its scripts and stylesheets inherit. */
    encoding = "utf-8";
    /** All stylesheets so far, by encoding and address. */
    readonly stylesheets: Map<string, Stylesheet> = new Map();
    readonly modules: Modules = new Modules(this);
    /** Whether links get full addresses, because the page is moved. */
    readonly movesLinks: boolean;
    /** Keep every image of a `srcset`, not just the largest. */
    readonly keepsAllSizes: boolean;
    /** The open `<picture>`, and whether every browser has found its image. */
    picture: { isDecided: boolean } | undefined;
    /** Settles at the end of the page. */
    readonly end: Promise<undefined>;
    /** Say that the page ends. */
    readonly finish: () => void;
    readonly #address: URL;
    /** The address as a link to it has it. */
    readonly #ownLink: string;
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
            absoluteLinks = address.protocol !== "file:",
            kinds = ["font", "image", "script", "style"],
            srcset,
        }: Pick<InlineOptions, "absoluteLinks" | "kinds" | "srcset">,
    ) {
        const { promise, resolve } = Promise.withResolvers<undefined>();
        this.end = promise;
        this.finish = (): void => {
            resolve(undefined);
        };
        this.#address = address;
        this.loader = loader;
        this.#kinds = new Set(kinds);
        this.movesLinks = absoluteLinks;
        this.keepsAllSizes = srcset === "all";
        this.#ownLink = this.link(address);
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
        // Nothing, or just a fragment, would name the page itself.
        const isPage = /^\s*(?:#|$)/u.test(value);
        const address = isPage ? null : URL.parse(value, base);
        return address === null || LOCAL.has(address.protocol)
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
                // An SVG image can show the part that the fragment names.
                const hash =
                    file.essence === "image/svg+xml" ? address.hash : "";
                return toDataUrl(printMediaType(file), file.body) + hash;
            },
        };
    }

    /**
     * Write an address from elsewhere, such as a stylesheet, for the page.
     *
     * @param address - The address.
     * @returns The address. From one file to another, it is relative.
     */
    link(address: URL): string {
        const { base } = this;
        const isFile =
            address.protocol === "file:" && base.protocol === "file:";
        if (!isFile || this.movesLinks || address.host !== base.host) {
            return address.href;
        }
        const path = relative(dirname(`${base.pathname}.`), address.pathname);
        // A colon in the first part would end a scheme.
        return `${path.includes(":") ? "./" : ""}${path}${address.search}${address.hash}`;
    }

    /**
     * Write an address of the page so that it works from anywhere.
     *
     * @param value - The address, as it is written.
     * @returns The full address, or just the fragment if it names a part of
     *   the page. `undefined` if it can stay as it is.
     */
    move(value: string): string | undefined {
        const address = URL.parse(value, this.base);
        if (!address) return undefined;
        const link = this.link(address);
        // Without a `<base>`, an empty address stays the page, wherever it is.
        if (value.trim() === "" && link === this.#ownLink) return undefined;
        const hash = link.indexOf("#");
        if (hash !== -1 && link.slice(0, hash) === this.#ownLink) {
            const fragment = link.slice(hash);
            return fragment === value ? undefined : fragment;
        }
        return URL.parse(value)?.href === link ? undefined : link;
    }
}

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
