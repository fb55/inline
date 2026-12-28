import {
    Stylesheet,
    checkStylesheet,
    loadStylesheet,
} from "../css/stylesheet.js";
import { textToDataUrl } from "../encode/data-url.js";
import { checkIntegrity } from "../load/integrity.js";
import type { Pending } from "./output.js";
import type { ContentRule, Page } from "./page.js";
import type { Tag } from "./tag.js";

/** Text that would end the element early, or that HTML would change. */
// oxlint-disable-next-line no-control-regex, require-unicode-regexp -- HTML replaces U+0000. With `u`, `i` would also match `ſtyle`.
const NOT_AS_TEXT = /<\/style|\u0000/i;

/** Attributes that say how to load a stylesheet. */
const LOADING_ATTRIBUTES = {
    charset: undefined,
    crossorigin: undefined,
    fetchpriority: undefined,
    hreflang: undefined,
    integrity: undefined,
    referrerpolicy: undefined,
};

/** Attributes that a `<style>` does without. */
const LINK_ATTRIBUTES = { href: undefined, rel: undefined, type: undefined };

/**
 * Inline the stylesheet of a `<link>`, also one that starts as a preload.
 *
 * @param tag - The `<link>`.
 * @param page - The page.
 * @returns What to write, or `undefined` to leave the tag.
 */
export function inlineStylesheet(tag: Tag, page: Page): Pending | undefined {
    const rel = tag.relations;
    const type = (tag.get("type") ?? "").trim().toLowerCase();
    if (!["", "text/css"].includes(type)) return undefined;
    const address = page.resolve(tag.get("href"), "style");
    if (!address) return undefined;

    const loading = loadStylesheet(
        address,
        { depth: 0, encoding: tag.get("charset") ?? page.encoding, page },
        (resource) => {
            checkStylesheet(resource);
            checkIntegrity(resource, tag.get("integrity"));
        },
    );

    /** Wait for the stylesheet, and for what it loads. */
    async function wait(): Promise<void> {
        await tag.wait();
        const stylesheet = await loading.ready;
        await stylesheet?.wait();
    }

    return {
        ready: wait(),
        render() {
            const stylesheet = loading.take();
            if (!stylesheet) return tag.print();
            // `<style>` is always on, unlike these.
            const needsLink =
                !rel.includes("stylesheet") ||
                rel.includes("alternate") ||
                tag.get("disabled") !== undefined ||
                NOT_AS_TEXT.test(stylesheet.text);
            const css = stylesheet.render([], needsLink);
            if (needsLink) {
                return tag.print({
                    ...LOADING_ATTRIBUTES,
                    href: textToDataUrl("text/css", css),
                });
            }
            const start = tag.print(
                { ...LOADING_ATTRIBUTES, ...LINK_ATTRIBUTES },
                "style",
            );
            return `${start}${css}</style>`;
        },
    };
}

/**
 * Inline what a `<style>` loads.
 *
 * @param tag - The start tag.
 * @param page - The page.
 * @returns How to write the element, or `undefined` to leave it.
 */
export function rewriteStyle(tag: Tag, page: Page): ContentRule | undefined {
    const type = (tag.get("type") ?? "").trim().toLowerCase();
    if (!["", "text/css"].includes(type)) return undefined;
    const { base, encoding } = page;
    return (text) => {
        const context = {
            base,
            depth: 0,
            encoding,
            isMoved: page.movesLinks,
            page,
        };
        const stylesheet = new Stylesheet(text, context);
        if (stylesheet.isPlain) return undefined;
        return {
            ready: Promise.all([stylesheet.wait(), tag.wait()]),
            render() {
                const css = stylesheet.render();
                return (
                    tag.print() +
                    (tag.isForeign
                        ? css.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
                        : css)
                );
            },
        };
    };
}

/**
 * Inline what a `style` attribute loads.
 *
 * @param tag - A start tag with the attribute.
 * @param page - The page.
 */
export function rewriteStyleAttribute(tag: Tag, page: Page): void {
    const { base, encoding } = page;
    const stylesheet = new Stylesheet(
        tag.get("style") ?? "",
        { base, depth: 0, encoding, isMoved: page.movesLinks, page },
        true,
    );
    if (stylesheet.isPlain) return;
    tag.set("style", {
        ready: stylesheet.wait(),
        render: () => stylesheet.render(),
    });
}
