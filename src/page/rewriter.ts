import { Parser } from "htmlparser2";

import { MAY_REFER } from "../css/tokens.js";
import { mayLink, moveLinks } from "./links.js";
import { Output, type Pending, type Piece } from "./output.js";
import type { ContentRule, Page } from "./page.js";
import { Place } from "./place.js";
import { declaresCharset, foreignRules, rules } from "./rules.js";
import { rewriteStyleAttribute } from "./style.js";
import { type Attribute, Tag } from "./tag.js";

/** Browsers look for the encoding this far. */
const CHARSET_DISTANCE = 1024;

/**
 * Write a tag that a rule changed.
 *
 * @param tag - The tag.
 * @returns The tag, or `undefined` if it stays as it is.
 */
function printChanges(tag: Tag): Piece | undefined {
    if (!tag.isChanged) return undefined;
    return { ready: tag.wait(), render: () => tag.print() };
}

/**
 * Finds the elements that load something and writes them anew. Everything else
 * is copied from the source as it is.
 */
export class PageRewriter {
    readonly output: Output = new Output();
    readonly #page: Page;
    readonly #parser: Parser;
    /** The source from `#offset` on. */
    #source = "";
    #offset = 0;
    /** Up to here, tags and text are complete. */
    #settled = 0;
    #nameEnd = 0;
    #attributesEnd = 0;
    readonly #attributes = new Map<string, Attribute>();
    /** The open element, if writing it takes its text too. */
    #element: { rule: ContentRule; tag: Tag; tagEnd: number } | undefined;
    #text = "";
    /** Where the page gets its `<meta charset>`, unless it has one. */
    readonly #charset = new Place();
    #charsetPosition: number | undefined;
    #hasImportMap: boolean;
    /** Before the open `<template>`, as an import map may do nothing in it. */
    #beforeTemplate: Place | undefined;

    /**
     * @param page - The page.
     * @param declareCharset - Add a `<meta charset>` if the page has none.
     */
    constructor(page: Page, declareCharset: boolean) {
        this.#page = page;
        if (!declareCharset) this.#charset.fill("");
        // Without changes to scripts, none needs one.
        this.#hasImportMap = !page.inlines("script") && !page.movesLinks;
        this.#parser = new Parser({
            onattribute: (name, value) => {
                this.#attribute(name, value);
            },
            onclosetag: (name) => {
                this.#page.parents.pop();
                if (name === "template" && !this.#parser.isInForeignContext()) {
                    this.#page.templates.pop();
                    if (this.#page.templates.length === 0) {
                        this.#leaveTemplate();
                    }
                }
                this.#closeTag();
            },
            oncomment: () => {
                this.#settle();
            },
            onopentag: (name, _attributes, isImplied) => {
                if (!isImplied) this.#openTag(name);
                this.#page.parents.push(
                    name === "picture" ? { isDecided: false } : undefined,
                );
            },
            onopentagname: () => {
                this.#attributes.clear();
                this.#nameEnd = this.#parser.endIndex;
                this.#attributesEnd = this.#nameEnd;
            },
            onprocessinginstruction: () => {
                this.#settle();
            },
            ontext: (text) => {
                this.#readText(text);
            },
        });
    }

    /**
     * Read a part of the page.
     *
     * @param chunk - The part.
     */
    write(chunk: string): void {
        this.#source += chunk;
        this.#parser.write(chunk);
        if (!this.#element) this.#copyUntil(this.#settled);
    }

    /** Read what is left. */
    end(): void {
        this.#parser.end();
        this.#leaveTemplate();
        this.#copyUntil(this.#offset + this.#source.length);
        const { sprites } = this.#page;
        this.output.add({
            ready: Promise.resolve(),
            render: () => sprites.print(),
        });
        this.#page.finish();
        if (this.#charsetPosition !== undefined) this.#declareCharset();
    }

    #slice(start: number, end: number): string {
        return this.#source.slice(start - this.#offset, end - this.#offset);
    }

    /** Everything up to the end of the current tag or text is complete. */
    #settle(): void {
        this.#settled = this.#parser.endIndex + 1;
    }

    #copyUntil(position: number): void {
        if (position <= this.#offset) return;
        this.output.add(this.#slice(this.#offset, position));
        this.#skipUntil(position);
    }

    #skipUntil(position: number): void {
        this.#source = this.#source.slice(position - this.#offset);
        this.#offset = position;
    }

    #attribute(name: string, value: string): void {
        // The first of several attributes with a name counts.
        const source = this.#slice(
            this.#parser.startIndex,
            this.#parser.endIndex,
        );
        this.#attributesEnd = this.#parser.endIndex;
        if (!this.#attributes.has(name)) {
            this.#attributes.set(name, { source, value });
        }
    }

    #openTag(name: string): void {
        const { startIndex } = this.#parser;
        const end = this.#parser.endIndex + 1;
        this.#settle();
        const isStart = name === "html" || name === "head";
        if (!isStart) this.#reserveCharset(startIndex);
        this.#changeTag(name, startIndex, end);
        if (name === "head") this.#reserveCharset(end);
    }

    #changeTag(name: string, startIndex: number, end: number): void {
        const isForeign = this.#parser.isInForeignContext();
        const rule = (isForeign ? foreignRules : rules).get(name.toLowerCase());
        const hasStyle = MAY_REFER.test(
            this.#attributes.get("style")?.value ?? "",
        );
        if (!rule && !hasStyle && !mayLink(name, isForeign)) return;

        const tag = new Tag({
            attributes: new Map(this.#attributes),
            isForeign,
            name: this.#slice(startIndex + 1, this.#nameEnd),
            tail: this.#slice(this.#attributesEnd, end),
        });
        moveLinks(tag, this.#page);
        if (hasStyle) rewriteStyleAttribute(tag, this.#page);
        if (declaresCharset(tag)) this.#charset.fill("");
        const result = rule?.(tag, this.#page);
        if (this.#page.templates.length > 0) this.#enterTemplate(startIndex);
        if (typeof result === "function") {
            this.#copyUntil(startIndex);
            this.#element = { rule: result, tag, tagEnd: end };
            this.#text = "";
        } else {
            this.#replace(startIndex, end, result ?? printChanges(tag));
        }
    }

    #readText(text: string): void {
        this.#settle();
        if (this.#element) {
            this.#text += text;
        } else if (/[^\t\n\f\r ]/u.test(text)) {
            this.#reserveCharset(this.#parser.startIndex);
        }
    }

    #closeTag(): void {
        if (!this.#element) return;
        const { rule, tag, tagEnd } = this.#element;
        this.#element = undefined;
        const piece = rule(this.#text);
        this.#addImportMap();
        if (piece === null) {
            this.#skipUntil(this.#parser.endIndex + 1);
            return;
        }
        this.#replace(
            this.#offset,
            piece === undefined ? tagEnd : this.#parser.startIndex,
            piece ?? printChanges(tag),
        );
    }

    /**
     * Add the import map before the first script that needs it, or before the
     * template around that. What goes in is known at the end of the page.
     */
    #addImportMap(): void {
        if (this.#hasImportMap) return;
        const { importers, modules } = this.#page;
        if (modules.isUsed) {
            this.#hasImportMap = true;
            importers.push(Promise.resolve(true));
        }
        if (importers.length === 0) return;
        this.#declareCharset();
        // A template gets it once it ends.
        if (!this.#beforeTemplate) this.output.add(this.#printMap(false));
    }

    /**
     * Write the import map, if one of the last scripts needs it.
     *
     * @param isRemoved - Remove the element once the browser has read it.
     * @returns The element or nothing, once the scripts are loaded.
     */
    #printMap(isRemoved: boolean): Pending {
        const { end, importers, modules } = this.#page;
        const scripts = importers.splice(0);
        let isNeeded = false;

        async function wait(): Promise<void> {
            const imports = await Promise.all(scripts);
            isNeeded = imports.includes(true);
            if (!isNeeded) return;
            await end;
            await modules.wait();
        }

        return {
            ready: wait(),
            render: () => (isNeeded ? modules.print(isRemoved) : ""),
        };
    }

    /**
     * Keep a place for the import map before a template, unless one is open.
     *
     * @param position - Where the template starts.
     */
    #enterTemplate(position: number): void {
        if (this.#beforeTemplate || this.#hasImportMap) return;
        this.#beforeTemplate = new Place();
        this.#copyUntil(position);
        this.output.add(this.#beforeTemplate);
    }

    #leaveTemplate(): void {
        // The import map becomes a child of the element with the shadow root.
        this.#beforeTemplate?.fill(this.#printMap(true));
        this.#beforeTemplate = undefined;
    }

    /**
     * Keep a place for a `<meta charset>` before the first content. It stays
     * empty if the page has its own, close enough for browsers to find it.
     *
     * @param position - Where the content starts.
     */
    #reserveCharset(position: number): void {
        if (this.#charset.isFilled) return;
        if (this.#charsetPosition === undefined) {
            this.#charsetPosition = position;
            this.#copyUntil(position);
            this.output.add(this.#charset);
        } else if (position - this.#charsetPosition > CHARSET_DISTANCE) {
            this.#declareCharset();
        }
    }

    #declareCharset(): void {
        this.#charset.fill('<meta charset="utf-8">');
    }

    #replace(start: number, end: number, piece: Piece | undefined): void {
        if (piece === undefined) return;
        this.#copyUntil(start);
        // The place for it comes after `<html>` and `<head>`.
        if (this.#charsetPosition !== undefined) this.#declareCharset();
        this.output.add(piece);
        this.#skipUntil(end);
    }
}
