import { textToDataUrl } from "../encode/data-url.js";
import { decodeText } from "../encode/decode.js";
import { checkIntegrity } from "../load/integrity.js";
import type { Resource } from "../load/resource.js";
import type { Pending } from "./output.js";
import type { Page } from "./page.js";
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
 * Check that a response can be a stylesheet.
 *
 * @param stylesheet - The response.
 */
function checkStylesheet({ essence }: Resource): void {
    if (essence !== "" && essence !== "text/css") {
        throw new TypeError(`The type of the stylesheet is ${essence}`);
    }
}

/**
 * Read a stylesheet. The charset of the server comes first, then `@charset`.
 *
 * @param stylesheet - The stylesheet.
 * @param fallback - The encoding of what loads it.
 * @returns The text.
 */
function readStylesheet({ body, charset }: Resource, fallback: string): string {
    const start = Buffer.from(body.subarray(0, 128)).toString("latin1");
    const declared = /^@charset "(?<label>[^"]*)";/u.exec(start)?.groups?.[
        "label"
    ];
    return decodeText(
        body,
        charset ??
            // The declaration is readable, so it is not UTF-16.
            (declared?.toLowerCase().startsWith("utf-16") === true
                ? "utf-8"
                : declared),
        fallback,
    );
}

/**
 * Inline the stylesheet of a `<link>`.
 *
 * @param tag - The `<link>`.
 * @param page - The page.
 * @returns What to write, or `undefined` to leave the tag.
 */
export function inlineStylesheet(tag: Tag, page: Page): Pending | undefined {
    const rel = (tag.get("rel") ?? "").toLowerCase().split(/[\t\n\f\r ]+/u);
    const type = (tag.get("type") ?? "").trim().toLowerCase();
    if (!rel.includes("stylesheet") || !["", "text/css"].includes(type)) {
        return undefined;
    }
    const address = page.resolve(tag.get("href"), "style");
    if (!address) return undefined;

    const loading = page.loader.load(address, "style", (resource) => {
        checkStylesheet(resource);
        checkIntegrity(resource, tag.get("integrity"));
    });
    return {
        ready: Promise.all([loading.ready, tag.wait()]),
        render() {
            const stylesheet = loading.take();
            if (!stylesheet) return tag.print();
            const css = readStylesheet(
                stylesheet,
                tag.get("charset") ?? page.encoding,
            );
            // `<style>` is always on, unlike these.
            const needsLink =
                rel.includes("alternate") ||
                tag.get("disabled") !== undefined ||
                NOT_AS_TEXT.test(css);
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
