import { toDataUrl } from "../encode/data-url.js";
import { printMediaType } from "../encode/media-type.js";
import type { Resource } from "../load/resource.js";
import type { Page, Rule } from "./page.js";
import { inlineScript } from "./script.js";
import { inlineStylesheet } from "./stylesheet.js";
import type { Tag } from "./tag.js";

/**
 * Check that a response can be an image.
 *
 * @param image - The response.
 */
function checkImage({ essence }: Resource): void {
    if (essence === "text/html") {
        throw new TypeError(`The type of the image is ${essence}`);
    }
}

/**
 * Inline an image.
 *
 * @param tag - The `<img>`.
 * @param page - The page.
 */
function inlineImage(tag: Tag, page: Page): undefined {
    const address = page.resolve(tag.get("src"), "image");
    if (!address) return;
    const loading = page.loader.load(address, "image", checkImage);
    tag.set("src", {
        ready: loading.ready,
        render() {
            const image = loading.take();
            return image && toDataUrl(printMediaType(image), image.body);
        },
    });
}

/**
 * Use the address of a `<base>`. Only the first one counts.
 *
 * @param tag - The `<base>`.
 * @param page - The page.
 */
function followBase(tag: Tag, page: Page): undefined {
    // What is in a template is not part of the page yet.
    if (page.templates > 0) return;
    const href = tag.get("href");
    if (href !== undefined) page.setBase(href);
}

/**
 * Note that a `<template>` starts.
 *
 * @param _tag - The tag.
 * @param page - The page.
 */
function startTemplate(_tag: Tag, page: Page): undefined {
    page.templates += 1;
}

/**
 * Tell if a tag declares the encoding of the page.
 *
 * @param tag - The tag.
 * @returns Whether it does.
 */
export function declaresCharset(tag: Tag): boolean {
    return (
        tag.name === "meta" &&
        (tag.get("charset") !== undefined ||
            (tag.get("http-equiv")?.toLowerCase() === "content-type" &&
                tag.get("content")?.includes("charset") === true))
    );
}

/**
 * Declare UTF-8, the encoding of the result.
 *
 * @param tag - The `<meta>`.
 */
function changeCharset(tag: Tag): undefined {
    if (!declaresCharset(tag)) return;
    const [name, value] =
        tag.get("charset") === undefined
            ? ["content", "text/html; charset=utf-8"]
            : ["charset", "utf-8"];
    if (/utf-?8/iu.test(tag.get(name) ?? "")) return;
    tag.set(name, { ready: Promise.resolve(), render: () => value });
}

/** What to do with an element, by its name. */
export const rules: ReadonlyMap<string, Rule> = new Map<string, Rule>([
    ["base", followBase],
    ["img", inlineImage],
    ["link", inlineStylesheet],
    ["meta", changeCharset],
    ["script", inlineScript],
    ["template", startTemplate],
]);
