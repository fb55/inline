import { textToDataUrl } from "../encode/data-url.js";
import { decodeText } from "../encode/decode.js";
import { isJavaScript } from "../encode/media-type.js";
import { checkIntegrity } from "../load/integrity.js";
import type { Resource } from "../load/resource.js";
import { printAddress } from "../script/address.js";
import type { Page } from "./page.js";
import type { ContentRule } from "./rule.js";
import type { Tag } from "./tag.js";

/** Text that would end the element early, or that HTML would change. */
// oxlint-disable-next-line no-control-regex, require-unicode-regexp -- HTML replaces U+0000. With `u`, `i` would also match `ſcript`.
const NOT_AS_TEXT = /<\/script|<!--|\u0000/i;

/** What comes before the first statement, with `"use strict"`. */
const START =
    /^(?:\s|\/\*[^]*?\*\/|\/\/.*)*(?:(?:"use strict"|'use strict')(?=\s*(?:;|[\n\r]|$)))?/u;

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
    return code.replace(
        START,
        (start) =>
            `${start};document.currentScript&&Object.defineProperty(document.currentScript,"src",{value:${printAddress(link)}});`,
    );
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
    const loading = page.loader.load(address, "script", (resource) => {
        checkScript(resource);
        checkIntegrity(resource, tag.get("integrity"));
    });

    return (text) => ({
        ready: Promise.all([loading.ready, tag.wait()]),
        render() {
            const script = loading.take();
            if (!script) return tag.print() + text;
            const source = decodeText(
                script.body,
                script.charset ?? tag.get("charset"),
                page.encoding,
            );
            const move = page.modules.move(source, script.address, false);
            const code = keepAddress(move?.() ?? source, page.link(address));
            // `defer` and `async` only work with an address, and scripts can
            // read the text of their own element.
            const needsAddress =
                tag.get("defer") !== undefined ||
                tag.get("async") !== undefined ||
                text.trim() !== "" ||
                NOT_AS_TEXT.test(code);
            const src = needsAddress
                ? textToDataUrl("text/javascript", code)
                : undefined;
            return (
                tag.print({ ...LOADING_ATTRIBUTES, src }) +
                (needsAddress ? text : code)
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
            return code === undefined
                ? tag.print() + text
                : tag.print({ ...LOADING_ATTRIBUTES, src: undefined }) + code;
        },
    });
}

/**
 * Inline what a script in the page imports.
 *
 * @param tag - The start tag.
 * @param page - The page.
 * @returns How to write the element.
 */
function moveScript(tag: Tag, page: Page): ContentRule {
    const loads = page.inlines("script");
    return (text) => {
        const print = page.modules.move(text, page.base, loads);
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
    if (!isClassic && !isModule && type !== "importmap") return undefined;

    page.modules.nonce ??= tag.get("nonce");
    if (tag.get("src") !== undefined) {
        const address = page.resolve(tag.get("src"), "script");
        if (!address || type === "importmap") return undefined;
        return isModule
            ? inlineModule(tag, page, address)
            : inlineClassic(tag, page, address);
    }
    if (!page.inlines("script") && !page.movesLinks) return undefined;
    return type === "importmap" ? moveImportMap(page) : moveScript(tag, page);
}
