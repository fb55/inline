import { Parser } from "htmlparser2";

import { MAY_REFER } from "../css/tokens.js";
import { mayLink, moveLinks } from "./links.js";
import { Output, type Piece } from "./output.js";
import type { Page } from "./page.js";
import { Place } from "./place.js";
import type { ContentRule } from "./rule.js";
import { declaresCharset, foreignRules, rules } from "./rules.js";
import { rewriteStyleAttribute } from "./style.js";
import { type Attribute, Tag } from "./tag.js";

/** Browsers look for the encoding this far. */
const CHARSET_DISTANCE = 1024;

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
    /** How to write the open element, if that takes its text too. */
    #contentRule: ContentRule | undefined;
    #text = "";
    /** Where the page gets its `<meta charset>`, unless it has one. */
    readonly #charset = new Place();
    #charsetPosition: number | undefined;
    #hasImportMap = false;

    /**
     * @param page - The page.
     * @param declareCharset - Add a `<meta charset>` if the page has none.
     */
    constructor(page: Page, declareCharset: boolean) {
        this.#page = page;
        if (!declareCharset) this.#charset.fill("");
        this.#parser = new Parser({
            onattribute: (name, value) => {
                this.#attribute(name, value);
            },
            onclosetag: (name) => {
                if (name === "picture") this.#page.picture = undefined;
                this.#closeTag();
            },
            oncomment: () => {
                this.#settle();
            },
            onopentag: (name, _attributes, isImplied) => {
                if (!isImplied) this.#openTag(name);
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
        if (!this.#contentRule) this.#copyUntil(this.#settled);
    }

    /** Read what is left. */
    end(): void {
        this.#parser.end();
        this.#copyUntil(this.#offset + this.#source.length);
        const { sprites } = this.#page;
        this.output.add({
            ready: sprites.wait(),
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
        if (name !== "html") {
            this.#reserveCharset(name === "head" ? end : startIndex);
        }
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
        if (typeof result === "function") {
            this.#copyUntil(startIndex);
            this.#contentRule = result;
            this.#text = "";
        } else if (result !== undefined) {
            this.#replace(startIndex, end, result);
        } else if (tag.isChanged) {
            this.#replace(startIndex, end, {
                ready: tag.wait(),
                render: () => tag.print(),
            });
        }
    }

    #readText(text: string): void {
        this.#settle();
        if (this.#contentRule) {
            this.#text += text;
        } else if (/[^\t\n\f\r ]/u.test(text)) {
            this.#reserveCharset(this.#parser.startIndex);
        }
    }

    #closeTag(): void {
        const rule = this.#contentRule;
        if (!rule) return;
        this.#contentRule = undefined;
        const piece = rule(this.#text);
        this.#addImportMap();
        if (piece === undefined) return;
        if (piece === null) {
            this.#skipUntil(this.#parser.endIndex + 1);
        } else {
            this.#replace(this.#offset, this.#parser.startIndex, piece);
        }
    }

    /**
     * Add the import map before the first script that needs it. What goes in
     * is known at the end of the page.
     */
    #addImportMap(): void {
        const { modules } = this.#page;
        if (this.#hasImportMap || !modules.isUsed) return;
        this.#hasImportMap = true;
        this.#declareCharset();
        this.output.add({
            ready: this.#waitForModules(),
            render: () => modules.print(),
        });
    }

    async #waitForModules(): Promise<void> {
        await this.#page.end;
        await this.#page.modules.wait();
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

    #replace(start: number, end: number, piece: Piece): void {
        this.#copyUntil(start);
        this.#declareCharset();
        this.output.add(piece);
        this.#skipUntil(end);
    }
}
