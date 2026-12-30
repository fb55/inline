import { textToDataUrl } from "../encode/data-url.js";
import { decodeText } from "../encode/decode.js";
import { isJavaScript } from "../encode/media-type.js";
import { checkIntegrity } from "../load/integrity.js";
import type { Resource } from "../load/resource.js";
import { printAddress } from "../script/address.js";
import { addStart } from "../script/start.js";
import type { Pending } from "./output.js";
import type { ContentRule, Page } from "./page.js";
import type { PendingValue, Tag } from "./tag.js";

/** Text that would end the element early, or that HTML would change. */
// oxlint-disable-next-line no-control-regex, require-unicode-regexp -- HTML replaces U+0000. With `u`, `i` would also match `ſcript`.
const NOT_AS_TEXT = /<\/script|<!--|\u0000/i;

/** The start of an `import()`. */
const MAY_IMPORT = /\bimport\s*\(/u;

/** Attributes that say how to load a script. */
const LOADING_ATTRIBUTES = {
    charset: undefined,
    crossorigin: undefined,
    fetchpriority: undefined,
    integrity: undefined,
    referrerpolicy: undefined,
};

/**
 * Check that a response can be a script.
 *
 * @param script - The response.
 */
function checkScript({ essence }: Resource): void {
    // Browsers run any text. A page here is an error page.
    if (/^(?:audio|image|video)\/|^text\/(?:csv|html)$/u.test(essence)) {
        throw new TypeError(`The type of the script is ${essence}`);
    }
}

/**
 * Keep the address in `document.currentScript.src`, which scripts use to find
 * their files. Bundles of webpack stop without it.
 *
 * @param code - The script.
 * @param link - Its address, as a link in the page has it.
 * @returns The script.
 */
function keepAddress(code: string, link: string): string {
    if (!/\bcurrentScript\b/u.test(code)) return code;
    return addStart(
        code,
        `document.currentScript&&this.Object.defineProperty(document.currentScript,"src",{value:${printAddress(link, "this")}});`,
    );
}

/**
 * Write a script that was loaded.
 *
 * @param tag - The start tag.
 * @param code - The script.
 * @param text - What the element has inside, if the script has to stay an
 *   address.
 * @returns The start tag and the text of the element.
 */
function printScript(tag: Tag, code: string, text?: string): string {
    const src =
        text === undefined ? undefined : textToDataUrl("text/javascript", code);
    return tag.print({ ...LOADING_ATTRIBUTES, src }) + (text ?? code);
}

/** A script on its way. */
interface PendingScript extends PendingValue {
    /** Resolves to whether the script may import something. */
    ready: Promise<boolean>;
}

/**
 * Load a classic script.
 *
 * @param tag - The tag that names it.
 * @param page - The page.
 * @param address - The address of the script.
 * @returns The script with its address, once it is loaded.
 */
function loadClassic(tag: Tag, page: Page, address: URL): PendingScript {
    const loading = page.loader.load(address, "script", (resource) => {
        checkScript(resource);
        checkIntegrity(resource, tag.get("integrity"));
    });

    async function mayImport(): Promise<boolean> {
        const [script] = await Promise.all([loading.ready, tag.wait()]);
        // Nearly every encoding has the same bytes for this.
        const code = new TextDecoder("latin1").decode(script?.body);
        return MAY_IMPORT.test(code);
    }

    return {
        ready: mayImport(),
        render() {
            const script = loading.take();
            if (!script) return undefined;
            const source = decodeText(
                script.body,
                script.charset ?? tag.get("charset"),
                page.encoding,
            );
            const move = page.modules.move(source, script.address, {
                isModule: false,
                loads: false,
            });
            return keepAddress(move?.() ?? source, page.link(address));
        },
    };
}

/**
 * Inline a script that the page asks for early. Code in `onload` often gives
 * the address to a `<script>`.
 *
 * @param tag - The `<link>`.
 * @param page - The page.
 * @returns What to write, or `undefined` to leave the tag.
 */
export function inlineScriptPreload(tag: Tag, page: Page): Pending | undefined {
    const address = page.resolve(tag.get("href"), "script");
    if (!address) return undefined;
    const { ready, render } = loadClassic(tag, page, address);
    return {
        ready,
        render() {
            const code = render();
            if (code === undefined) return tag.print();
            const href = textToDataUrl("text/javascript", code);
            return tag.print({ ...LOADING_ATTRIBUTES, href });
        },
    };
}

/**
 * Inline a classic script.
 *
 * @param tag - The start tag.
 * @param page - The page.
 * @param address - The address of the script.
 * @returns How to write the element.
 */
function inlineClassic(tag: Tag, page: Page, address: URL): ContentRule {
    const { ready, render } = loadClassic(tag, page, address);
    // In a `<template>`, an import map may do nothing.
    const canHaveMap = page.templates.length === 0;
    let needsMap = false;

    async function prepare(): Promise<void> {
        needsMap = (await ready) && canHaveMap;
        if (!needsMap) return;
        await page.end;
        await page.modules.wait();
    }

    return (text) => ({
        ready: prepare(),
        render() {
            // A module that is imported before the map loads from its address.
            const map = needsMap ? page.modules.print(false) : "";
            const code = render();
            if (code === undefined) return map + tag.print() + text;
            // `defer`, `async` and `onload` only work with an address, and
            // scripts can read the text of their own element.
            const needsAddress =
                tag.get("defer") !== undefined ||
                tag.get("async") !== undefined ||
                tag.get("onload") !== undefined ||
                text.trim() !== "" ||
                NOT_AS_TEXT.test(code);
            return (
                map + printScript(tag, code, needsAddress ? text : undefined)
            );
        },
    });
}

/**
 * Inline a module, with all it imports.
 *
 * @param tag - The start tag.
 * @param page - The page.
 * @param address - The address of the module.
 * @returns How to write the element.
 */
function inlineModule(tag: Tag, page: Page, address: URL): ContentRule {
    const print = page.modules.loadEntry(address, tag.get("integrity"));
    return (text) => ({
        ready: Promise.all([page.modules.wait(), tag.wait()]),
        render() {
            const code = print();
            if (code === undefined) return tag.print() + text;
            // As above.
            const needsAddress =
                tag.get("onload") !== undefined || text.trim() !== "";
            return printScript(tag, code, needsAddress ? text : undefined);
        },
    });
}

/**
 * Inline what a script in the page imports.
 *
 * @param tag - The start tag.
 * @param page - The page.
 * @param isModule - Whether it is a module.
 * @returns How to write the element.
 */
function moveScript(tag: Tag, page: Page, isModule: boolean): ContentRule {
    const loads = page.inlines("script");
    return (text) => {
        const print = page.modules.move(text, page.base, { isModule, loads });
        return (
            print && {
                ready: Promise.all([page.modules.wait(), tag.wait()]),
                render: () => tag.print() + print(),
            }
        );
    };
}

/**
 * Add an import map to that of the result.
 *
 * @param page - The page.
 * @returns How to write the element: removed, unless it is wrong.
 */
function moveImportMap(page: Page): ContentRule {
    return (text) => {
        try {
            page.modules.addMap(text);
            return null;
        } catch {
            return undefined;
        }
    };
}

/**
 * Inline a script and what it imports.
 *
 * @param tag - The start tag.
 * @param page - The page.
 * @returns How to write the element, or `undefined` to leave it.
 */
export function inlineScript(tag: Tag, page: Page): ContentRule | undefined {
    const type = (tag.get("type") ?? "").toLowerCase();
    const isModule = type === "module";
    const isClassic = type.trim() === "" || isJavaScript(type.trim());
    // Current browsers skip `nomodule`.
    if (isClassic && tag.get("nomodule") !== undefined) return undefined;
    const isMap = type === "importmap" && !page.isInert;
    if (!isClassic && !isModule && !isMap) return undefined;

    page.modules.nonce ??= tag.get("nonce");
    if (tag.get("src") !== undefined) {
        const address = page.resolve(tag.get("src"), "script");
        if (!address || isMap) return undefined;
        return isModule
            ? inlineModule(tag, page, address)
            : inlineClassic(tag, page, address);
    }
    if (!page.inlines("script") && !page.movesLinks) return undefined;
    return isMap ? moveImportMap(page) : moveScript(tag, page, isModule);
}
