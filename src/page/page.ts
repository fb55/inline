import type { Loader } from "../load/loader.js";
import type { ResourceKind } from "../options.js";
import type { Piece } from "./output.js";
import type { Tag } from "./tag.js";

// oxlint-disable-next-line no-script-url -- Listed so that nothing loads it.
const JAVASCRIPT = "javascript:";

/** Schemes with nothing to load, or nothing that can be loaded again. */
const LOCAL = new Set(["about:", "blob:", "data:", JAVASCRIPT]);

/**
 * What the rules for elements know about the page.
 */
export class Page {
    readonly loader: Loader;
    /** The encoding of the page, which its scripts and stylesheets inherit. */
    encoding = "utf-8";
    /** How many `<template>` elements are open. */
    templates = 0;
    readonly #address: URL;
    /** The address of the first `<base>`. */
    #base: URL | undefined;
    readonly #kinds: ReadonlySet<ResourceKind>;

    /**
     * @param address - The address of the page.
     * @param loader - Loads the resources.
     * @param kinds - What to inline.
     */
    constructor(
        address: URL,
        loader: Loader,
        kinds: readonly ResourceKind[] = ["image", "script", "style"],
    ) {
        this.#address = address;
        this.loader = loader;
        this.#kinds = new Set(kinds);
    }

    /**
     * Change what relative addresses resolve against.
     *
     * @param href - The address from a `<base>`.
     */
    setBase(href: string): void {
        // A wrong address in the first one counts too.
        this.#base ??= URL.parse(href.trim(), this.#address) ?? this.#address;
    }

    /**
     * Find the resource an attribute names.
     *
     * @param value - The attribute.
     * @param kind - What the page uses it for.
     * @returns The address, or `undefined` if there is nothing to inline.
     */
    resolve(value: string | undefined, kind: ResourceKind): URL | undefined {
        if (!this.#kinds.has(kind) || value === undefined) return undefined;
        const trimmed = value.trim();
        const address =
            trimmed === ""
                ? null
                : URL.parse(trimmed, this.#base ?? this.#address);
        return address === null || LOCAL.has(address.protocol)
            ? undefined
            : address;
    }
}

/** Writes an element's start tag and its text. */
export type ContentRule = (text: string) => Piece;

/**
 * Looks at a start tag, and sets new values for its attributes. To write more
 * than the tag, it returns what to write in its place, or how to write it
 * together with the text of the element.
 */
export type Rule = (tag: Tag, page: Page) => ContentRule | Piece | undefined;
