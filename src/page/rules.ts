import type { ResourceKind } from "../options.js";
import {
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
import type { Page } from "./page.js";
import type { Rule } from "./rule.js";
import { inlineScript } from "./script.js";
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
    if (relations.includes("modulepreload") && page.inlines("script")) {
        return dropPreload(tag, page);
    }
    const kind = PRELOADED.get(tag.get("as")?.toLowerCase());
    if (relations.includes("preload") && kind && page.inlines(kind)) {
        if (tag.get("onload") === undefined) return dropPreload(tag, page);
        // `onload` often turns the preload into a stylesheet.
        if (kind === "style") return inlineStylesheet(tag, page);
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
    const href = tag.get("href");
    if (href === undefined) return undefined;
    page.setBase(href);
    if (!page.movesLinks) return undefined;
    return tag.get("target") === undefined
        ? ""
        : tag.print({ href: undefined });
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

/**
 * Drop a content security policy once something is inlined. It allows the
 * places that the page loaded from, not the page itself.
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
        isStale = await page.loader.hasResources();
    }

    return { ready: wait(), render: () => (isStale ? "" : tag.print()) };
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
    if (name === "content-security-policy") return dropPolicy(tag, page);
    changeCharset(tag);
    return undefined;
}

/** What to do with an element, by its name. */
export const rules: ReadonlyMap<string, Rule> = new Map<string, Rule>([
    ["audio", inlineMedia],
    ["base", followBase],
    ["body", inlineBackground],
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
