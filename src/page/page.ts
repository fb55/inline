import type { Stylesheet } from "../css/stylesheet.js";
import { toDataUrl } from "../encode/data-url.js";
import { printMediaType } from "../encode/media-type.js";
import type { Loader } from "../load/loader.js";
import type { Resource } from "../load/resource.js";
import type { InlineOptions, ResourceKind } from "../options.js";
import { Modules } from "../script/modules.js";
import { Sprites } from "../svg/sprites.js";
import type { Piece } from "./output.js";
import type { PendingValue, Tag } from "./tag.js";

// oxlint-disable-next-line no-script-url -- Listed so that nothing loads it.
const JAVASCRIPT = "javascript:";

/** Schemes with nothing to load, or nothing that can be loaded again. */
const LOCAL = new Set(["about:", "blob:", "data:", JAVASCRIPT]);

/**
 * Check that a response can be what an attribute names.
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
    readonly origin: string;
    /** The encoding of the page, which its scripts and stylesheets inherit. */
    encoding = "utf-8";
    /** The open `<template>` elements, and whether each is inert. */
    readonly templates: boolean[] = [];
    /** All stylesheets so far, by encoding and address. */
    readonly stylesheets: Map<string, Stylesheet> = new Map();
    readonly modules: Modules = new Modules(this);
    readonly sprites: Sprites = new Sprites(this);
    /**
     * Whether each classic script may import something before the page ends,
     * once it is loaded. Those with a place for the import map are gone.
     */
    readonly importers: Promise<boolean>[] = [];
    /** Whether links get full addresses, because the page is moved. */
    readonly movesLinks: boolean;
    /** Keep every image of a `srcset`, not just the largest. */
    readonly keepsAllSizes: boolean;
    /** Keep each content security policy, also if it blocks what is inlined. */
    readonly keepsPolicies: boolean;
    /** The text of each content security policy that was removed so far. */
    readonly removedPolicies: string[] = [];
    /** Whether a script or style of the page gets another text. */
    changesText = false;
    /**
     * The open elements. For a `<picture>`, whether every browser has found
     * its image.
     */
    readonly parents: ({ isDecided: boolean } | undefined)[] = [];
    /** Settles at the end of the page. */
    readonly end: Promise<undefined>;
    /** Say that the page ends. */
    readonly finish: () => void;
    readonly #address: URL;
    /** The address as a link to it has it. */
    readonly ownLink: string;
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
            keepPolicies = false,
            kinds = ["font", "image", "script", "style"],
            srcset,
        }: Pick<
            InlineOptions,
            "absoluteLinks" | "keepPolicies" | "kinds" | "srcset"
        >,
    ) {
        const { promise, resolve } = Promise.withResolvers<undefined>();
        this.end = promise;
        this.finish = (): void => {
            resolve(undefined);
        };
        this.#address = address;
        this.loader = loader;
        this.origin = address.origin;
        this.#kinds = new Set(kinds);
        this.movesLinks = absoluteLinks;
        this.keepsAllSizes = srcset === "all";
        this.keepsPolicies = keepPolicies;
        this.ownLink = address.href;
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
     * Whether this is in a `<template>`, where scripts and import maps do
     * nothing. A shadow root is part of the page.
     *
     * @returns Whether such a template is open.
     */
    get isInert(): boolean {
        return this.templates.at(-1) === true;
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
        return address === null ||
            this.isPart(address) ||
            LOCAL.has(address.protocol)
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
        kind: Exclude<ResourceKind, "style">,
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

    /**
     * Tell if an address names a part of the page.
     *
     * @param address - The address.
     * @returns Whether it is that of the page, with a fragment.
     */
    isPart({ href }: URL): boolean {
        return href.startsWith(`${this.ownLink}#`);
    }

    /**
     * Write an address from elsewhere, such as a stylesheet, for the page.
     *
     * @param address - The address.
     * @param written - How it was written there.
     * @returns The address, or just the fragment if it names a part of the
     *   page. If links stay relative, so is this one, unless it leads to
     *   another server.
     */
    link(address: URL, written = ""): string {
        if (this.isPart(address)) {
            return address.href.slice(this.ownLink.length);
        }
        const { base } = this;
        const isNear =
            address.protocol === base.protocol && address.host === base.host;
        if (this.movesLinks || !isNear) return address.href;
        const isRooted = /^\s*\//u.test(written) || URL.canParse(written);
        // On a server, this works from every path, as a 404 page needs.
        if (isRooted && address.protocol !== "file:") {
            const path = address.pathname.replace(/^\/(?=\/)/u, "/./");
            return path + address.search + address.hash;
        }
        const from = base.pathname.split("/");
        const to = address.pathname.split("/");
        const last = Math.min(from.length, to.length) - 1;
        const same = from.findIndex(
            (name, index) => index === last || name !== to[index],
        );
        // No relative address leads to another drive of Windows.
        const names = [from[1], to[1]];
        if (same === 1 && names.some((name) => /^[a-z]:$/iu.test(name))) {
            return address.href;
        }
        const path =
            "../".repeat(from.length - 1 - same) + to.slice(same).join("/");
        // Nothing would be the page itself, a slash would start at the root, and
        // a colon would end a scheme.
        const start = /^(?:$|\/)|:/u.test(path) ? "./" : "";
        return `${start}${path}${address.search}${address.hash}`;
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
        if (!address || !this.movesLinks) return undefined;
        const link = this.link(address);
        // Without a `<base>`, an empty address stays the page, wherever it is.
        if (value.trim() === "" && link === this.ownLink) return undefined;
        return link === value || URL.parse(value)?.href === link
            ? undefined
            : link;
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
