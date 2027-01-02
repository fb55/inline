import { type CSSToken, TokenType, tokenizer } from "@csstools/css-tokenizer";

import type { ResourceKind } from "../options.js";
import { MAY_REFER } from "./tokens.js";

/**
 * An address in a stylesheet.
 */
export interface Reference {
    /** The string or `url()` with the address. */
    start: number;
    end: number;
    /** Whether that is a string, maybe in a `url()`. */
    isString: boolean;
    /** The address, without escapes. */
    address: string;
    /** What it is for. Another stylesheet is an `@import`. */
    kind: ResourceKind;
    /** Whether it is a font that every current browser reads. */
    isCommon: boolean;
    /** Whether browsers have no use for it: a font format that none reads. */
    isSpare: boolean;
    /** Whether it is a font after one that all browsers read. */
    isFallback: boolean;
}

/** The format of a font, after its address. */
const FONT_FORMAT =
    /(?:\s*\))?\s*(?:format\(\s*["']?(?<format>[-\w]+)["']?\s*\)\s*)?(?:(?<tech>tech\()|(?=[,;}]|$))/iuy;

/** Font formats that every current browser reads. */
const COMMON_FORMATS = new Set(["opentype", "truetype", "woff", "woff2"]);
/** Font formats that no current browser reads. */
const OLD_FORMATS = new Set(["embedded-opentype", "svg"]);

/** Functions in which a string is an address. */
const IMAGE_SETS = new Set(["-webkit-image-set(", "image-set("]);

/**
 * Tell if a token closes what is open. Otherwise it means nothing.
 *
 * @param token - The token.
 * @param open - The innermost entry of what is open.
 * @returns Whether it does.
 */
function closes(token: string, open: string): boolean {
    if (token === ")") return open.endsWith("(");
    if (token === "]") return open === "[";
    return token === "}" && open.startsWith("{");
}

/**
 * Reads CSS for the addresses it loads.
 */
class ReferenceScanner {
    readonly references: Reference[] = [];
    readonly #css: string;
    /** The end of the current token. */
    #position = 0;
    /** What is open: functions with their name, and `{` with its at-rule. */
    readonly #open: string[];
    /** The at-rule this is part of, up to its `{` or `;`. */
    #atRule = "";
    #isStart = true;
    /** `@import` has to come before other rules. */
    #canImport: boolean;
    /** Whether this declaration had a font that every browser reads. */
    #hasCommonFont = false;

    constructor(css: string, isDeclarations: boolean) {
        this.#css = css;
        this.#open = isDeclarations ? ["{"] : [];
        this.#canImport = !isDeclarations;
    }

    scan(): void {
        // Browsers read U+0000 as U+FFFD.
        const css = this.#css.replaceAll("\0", "\uFFFD");
        // One by one, as all tokens together take far more memory than the text.
        const { endOfFile, nextToken } = tokenizer({ css });
        while (!endOfFile()) this.#readToken(nextToken());
    }

    #readToken([type, source, start, last, data]: CSSToken): void {
        this.#position = last + 1;
        switch (type) {
            case TokenType.Comment:
            case TokenType.Whitespace:
            case TokenType.CDO:
            case TokenType.CDC: {
                return;
            }
            case TokenType.AtKeyword: {
                if (this.#isStart) {
                    this.#atRule = `@${data.value.toLowerCase()}`;
                }
                break;
            }
            case TokenType.Function: {
                this.#open.push(`${data.value.toLowerCase()}(`);
                break;
            }
            case TokenType.URL: {
                this.#add(data.value, start, false);
                break;
            }
            case TokenType.String: {
                this.#readString(data.value, start);
                break;
            }
            default: {
                this.#readOther(source);
                return;
            }
        }
        this.#isStart = false;
    }

    #readString(text: string, start: number): void {
        const parent = this.#open.at(-1) ?? "";
        const isAddress =
            parent === "" && ["@import", "@namespace"].includes(this.#atRule);
        if (isAddress || parent === "url(" || IMAGE_SETS.has(parent)) {
            this.#add(text, start, true);
        }
    }

    #readOther(token: string): void {
        const parent = this.#open.at(-1) ?? "";
        this.#isStart = false;
        if (token === "{") {
            // Everything but an `@import` may be nested.
            this.#canImport &&= this.#open.length > 0;
            this.#open.push(`{${this.#atRule}`);
        } else if (token === "(" || token === "[") {
            this.#open.push(token);
        } else if (closes(token, parent)) {
            this.#open.pop();
        }
        const isEnd = ["{", "}", ";"].includes(token);
        if (isEnd && (this.#open.at(-1) ?? "{").startsWith("{")) {
            this.#isStart = true;
            this.#atRule = "";
            this.#hasCommonFont = false;
        }
    }

    #add(address: string, start: number, isString: boolean): void {
        const kind = this.#findKind();
        // An address with nothing but a fragment is about the page itself.
        if (!kind || /^\s*(?:#|$)/u.test(address)) return;
        const support =
            kind === "font" ? this.#findSupport(address) : undefined;
        this.references.push({
            address,
            end: this.#position,
            isCommon: support === "all",
            isFallback: kind === "font" && this.#hasCommonFont,
            isSpare: support === "none",
            isString,
            kind,
            start,
        });
        this.#hasCommonFont ||= support === "all";
    }

    /**
     * Find out what an address at this place is for.
     *
     * @returns The kind, or `undefined` if nothing is loaded.
     */
    #findKind(): ResourceKind | undefined {
        if (this.#atRule === "") {
            const block = this.#open.findLast((name) => name.startsWith("{"));
            if (block === undefined) return undefined;
            return block === "{@font-face" ? "font" : "image";
        }
        // After a namespace, browsers ignore imports.
        if (this.#atRule === "@namespace") this.#canImport = false;
        const isImport =
            this.#atRule === "@import" &&
            this.#canImport &&
            this.#open.every((name) => name === "url(");
        if (!isImport) return undefined;
        // The media list or a condition follows.
        this.#atRule = "@import with an address";
        return "style";
    }

    /**
     * Find out which browsers read the font at this place.
     *
     * @param address - Its address.
     * @returns Whether all, none or some of the current ones do.
     */
    #findSupport(address: string): "all" | "none" | "some" {
        FONT_FORMAT.lastIndex = this.#position;
        const match = FONT_FORMAT.exec(this.#css);
        // Whatever follows, it is no reason to do without the other fonts.
        if (!match) return "some";
        const groups: Partial<Record<string, string>> = match.groups ?? {};
        const format = groups["format"]?.toLowerCase();
        const isOld =
            format === undefined
                ? /^[^#?]*\.(?:eot|svg)(?:[#?]|$)/iu.test(address)
                : OLD_FORMATS.has(format);
        if (isOld) return "none";
        const isCommon =
            groups["tech"] === undefined &&
            (format === undefined || COMMON_FORMATS.has(format));
        return isCommon ? "all" : "some";
    }
}

/**
 * Find what a stylesheet loads.
 *
 * @param css - The stylesheet, or the declarations of a `style` attribute.
 * @param isDeclarations - Whether it is the latter.
 * @returns The addresses, in order.
 */
export function findReferences(
    css: string,
    isDeclarations: boolean,
): Reference[] {
    if (!MAY_REFER.test(css)) return [];
    const scanner = new ReferenceScanner(css, isDeclarations);
    scanner.scan();
    return scanner.references;
}
