import type { ResourceKind } from "../options.js";
import {
    inlineAttribute,
    inlineBackground,
    inlineIcon,
    inlineImage,
    inlineImageButton,
    inlineMedia,
    inlineSource,
    inlineSvgImage,
    inlineSvgUse,
    startPicture,
} from "./images.js";
import type { Piece } from "./output.js";
import type { Page, Rule } from "./page.js";
import { inlineScript, inlineScriptPreload } from "./script.js";
import { inlineStylesheet, rewriteStyle } from "./style.js";
import type { Tag } from "./tag.js";

/** What the `as` of a preload stands for. */
const PRELOADED: ReadonlyMap<string | undefined, ResourceKind> = new Map([
    ["audio", "media"],
    ["font", "font"],
    ["image", "image"],
    ["script", "script"],
    ["style", "style"],
    ["track", "media"],
    ["video", "media"],
]);

/** The words of a `rel` that ask for something early. */
const PRELOADS = new Set(["", "modulepreload", "preload"]);

/** Attributes with code to run once a file is there, or is not. */
const HANDLERS = ["onload", "onerror"];

/**
 * Drop a preload of something that the page has inside. What else the element
 * is for stays.
 *
 * @param tag - The `<link>`.
 * @param page - The page.
 * @returns What to write, or `undefined` to write the tag.
 */
function dropPreload(tag: Tag, page: Page): Piece | undefined {
    const others = tag.relations.filter((name) => !PRELOADS.has(name));
    if (others.length === 0) return "";
    tag.replace("rel", others.join(" "));
    return inlineIcon(tag, page);
}

/**
 * Inline what a `<link>` loads.
 *
 * @param tag - The tag.
 * @param page - The page.
 * @returns What to write, or `undefined` to write the tag.
 */
function inlineLink(tag: Tag, page: Page): Piece | undefined {
    const { relations } = tag;
    if (relations.includes("stylesheet")) return inlineStylesheet(tag, page);
    let kind: ResourceKind | undefined;
    if (relations.includes("modulepreload")) {
        kind = "script";
    } else if (relations.includes("preload")) {
        kind = PRELOADED.get(tag.get("as")?.toLowerCase());
    }
    if (kind && page.inlines(kind)) {
        // Its handlers may do more, such as turn it into a stylesheet.
        if (!HANDLERS.some((name) => tag.get(name) !== undefined)) {
            return dropPreload(tag, page);
        }
        if (kind === "style") return inlineStylesheet(tag, page);
        if (relations.includes("preload") && kind === "script") {
            return inlineScriptPreload(tag, page);
        }
        // With a set of images, browsers ignore `href`. The set stays links.
        if ((tag.get("imagesrcset") ?? "") === "") {
            inlineAttribute(tag, page, { kind, name: "href" });
        }
        return undefined;
    }
    return inlineIcon(tag, page);
}

/**
 * Use the address of a `<base>`. Only the first one counts. When all links are
 * full addresses, it goes: links within the page would leave the file.
 *
 * @param tag - The `<base>`.
 * @param page - The page.
 * @returns The tag without the address, or `undefined` to leave it.
 */
function followBase(tag: Tag, page: Page): string | undefined {
    // What is in a template is not part of the page yet.
    if (page.templates.length > 0) return undefined;
    const href = tag.get("href");
    if (href === undefined) return undefined;
    page.setBase(href);
    if (!page.movesLinks) return undefined;
    return tag.get("target") === undefined
        ? ""
        : tag.print({ href: undefined });
}

/**
 * Give the text of a frame the `<base>` that it takes from the page.
 *
 * @param tag - The `<iframe>`.
 * @param page - The page.
 */
function moveFrame(tag: Tag, page: Page): undefined {
    const text = tag.get("srcdoc");
    if (
        !page.movesLinks ||
        text === undefined ||
        /<base\s[^<>]*href/iu.test(text)
    ) {
        return;
    }
    const href = page.base.href.replaceAll("&", "&amp;");
    tag.replace("srcdoc", `<base href="${href}">${text}`);
}

/**
 * Note that a `<template>` starts.
 *
 * @param tag - The tag.
 * @param page - The page.
 */
function startTemplate(tag: Tag, page: Page): undefined {
    const isInert =
        page.isInert ||
        !/^(?:closed|open)$/iu.test(tag.get("shadowrootmode") ?? "");
    page.templates.push({ isInert, picture: page.picture });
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
                /charset/iu.test(tag.get("content") ?? "")))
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

/**
 * Drop a content security policy once something is inlined. It allows the
 * places that the page loaded from, not the page itself. It may also name the
 * scripts and styles of the page by their hashes. The caller finds it on a
 * list.
 *
 * @param tag - The `<meta>`.
 * @param page - The page.
 * @returns The policy, or nothing. Known at the end of the page.
 */
function dropPolicy(tag: Tag, page: Page): Piece {
    let isStale = false;

    /** Wait for the first resource, if there is any. */
    async function wait(): Promise<void> {
        await page.end;
        isStale = page.changesText || (await page.loader.hasResources());
    }

    return {
        ready: wait(),
        render() {
            if (!isStale) return tag.print();
            page.removedPolicies.push(tag.get("content") ?? "");
            return "";
        },
    };
}

/**
 * Change a `<meta>` that does not fit the result.
 *
 * @param tag - The tag.
 * @param page - The page.
 * @returns What to write, or `undefined` to write the tag.
 */
function changeMeta(tag: Tag, page: Page): Piece | undefined {
    const name = tag.get("http-equiv")?.toLowerCase();
    if (name === "content-security-policy" && !page.keepsPolicies) {
        return dropPolicy(tag, page);
    }
    changeCharset(tag);
    return undefined;
}

/** What to do with an element, by its name. */
export const rules: ReadonlyMap<string, Rule> = new Map<string, Rule>([
    ["audio", inlineMedia],
    ["base", followBase],
    ["body", inlineBackground],
    ["iframe", moveFrame],
    ["img", inlineImage],
    ["input", inlineImageButton],
    ["link", inlineLink],
    ["meta", changeMeta],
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
    ["use", inlineSvgUse],
]);
