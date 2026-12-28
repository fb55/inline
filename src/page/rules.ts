import {
    inlineBackground,
    inlineIcon,
    inlineImage,
    inlineImageButton,
    inlineMedia,
    inlineSource,
    inlineSvgImage,
    startPicture,
} from "./images.js";
import type { Pending } from "./output.js";
import type { Page, Rule } from "./page.js";
import { inlineScript } from "./script.js";
import { inlineStylesheet, rewriteStyle } from "./style.js";
import type { Tag } from "./tag.js";

/**
 * Inline what a `<link>` loads.
 *
 * @param tag - The tag.
 * @param page - The page.
 * @returns What to write, or `undefined` to write the tag.
 */
function inlineLink(tag: Tag, page: Page): Pending | undefined {
    return tag.relations.includes("stylesheet")
        ? inlineStylesheet(tag, page)
        : inlineIcon(tag, page);
}

/**
 * Use the address of a `<base>`. Only the first one counts.
 *
 * @param tag - The `<base>`.
 * @param page - The page.
 */
function followBase(tag: Tag, page: Page): undefined {
    // What is in a template is not part of the page yet.
    if (page.templates.length > 0) return;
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
    page.templates.push(page.picture);
    page.picture = undefined;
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
    ["audio", inlineMedia],
    ["base", followBase],
    ["body", inlineBackground],
    ["img", inlineImage],
    ["input", inlineImageButton],
    ["link", inlineLink],
    ["meta", changeCharset],
    ["picture", startPicture],
    ["script", inlineScript],
    ["source", inlineSource],
    ["style", rewriteStyle],
    ["table", inlineBackground],
    ["tbody", inlineBackground],
    ["td", inlineBackground],
    ["template", startTemplate],
    ["tfoot", inlineBackground],
    ["th", inlineBackground],
    ["thead", inlineBackground],
    ["tr", inlineBackground],
    ["track", inlineMedia],
    ["video", inlineMedia],
]);

/** The same for elements in SVG images and formulas. */
export const foreignRules: ReadonlyMap<string, Rule> = new Map<string, Rule>([
    ["feimage", inlineSvgImage],
    ["image", inlineSvgImage],
    ["style", rewriteStyle],
]);
