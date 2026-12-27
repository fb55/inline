import { EventEmitter } from "node:events";
import { readFile } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import { resolve as resolveUrl } from "node:url";

import Cornet from "cornet";
import { getOuterHTML } from "domutils";
import { ElementType, Parser, type ParserOptions } from "htmlparser2";
import minreq from "minreq";

/**
 * Which resources to inline, and options for the parser.
 */
export interface InlineOptions extends ParserOptions {
    /** Inline images as data URIs. Defaults to `true`. */
    images?: boolean;
    /** Inline scripts. Defaults to `true`. */
    scripts?: boolean;
    /** Inline stylesheets. Defaults to `true`. */
    stylesheets?: boolean;
}

/**
 * Called once with the page, all resources inlined.
 */
export type InlineCallback = (error: null, html: string) => void;

/**
 * The response of an HTTP request; `null` for a file.
 */
export interface LoadResponse {
    /** The address of the response, after redirects. */
    location: string;
    statusCode: number;
    headers: IncomingHttpHeaders;
}

/**
 * Called with a loaded resource.
 */
export type LoadCallback = (
    ...args:
        | [
              error: Error,
              response: LoadResponse | null | undefined,
              body: undefined,
          ]
        | [error: null, response: LoadResponse | null, body: Buffer]
) => void;

/**
 * Called with a resource as a data URI, or with only the error.
 */
export type DataURICallback = (
    ...args: [error: Error, uri?: undefined] | [error: null, uri: string]
) => void;

type Loaded = Parameters<LoadCallback>;
type DomNode = Parameters<typeof getOuterHTML>[0];

/**
 * A node of the document `cornet` builds.
 */
export interface InlineNode {
    type: string;
    name?: string;
    data?: string;
    attribs?: Record<string, string>;
    children?: InlineNode[];
    parent?: InlineNode | null;
}

/**
 * The handler that builds the document and finds the resources.
 */
export interface InlineHandler extends EventEmitter {
    select(selector: string, cb: (elem: InlineElement) => void): void;
}

/**
 * An element `cornet` found.
 */
export interface InlineElement extends InlineNode {
    attribs: Record<string, string>;
    children: InlineNode[];
    parent: InlineNode & { children: InlineNode[] };
}

/**
 * Inlines all images, stylesheets and scripts of a page. Write the page to
 * it, and the callback receives the result.
 */
export class Inline extends EventEmitter {
    declare writable: boolean;

    url: string;
    cb: InlineCallback;
    options: InlineOptions;
    _cache: Record<string, Loaded | null>;
    _pending: number;
    handler: InlineHandler;
    parser: Parser;
    dom: InlineNode[] | null;

    /**
     * @param url - The address of the page, against which resources resolve.
     * @param cb - Called with the page, all resources inlined.
     */
    constructor(url: string, cb: InlineCallback);
    /**
     * @param url - The address of the page, against which resources resolve.
     * @param options - Which resources to inline.
     * @param cb - Called with the page, all resources inlined.
     */
    constructor(
        url: string,
        options: InlineOptions | false | null | undefined,
        cb: InlineCallback,
    );
    constructor(
        url: string,
        options: InlineOptions | InlineCallback | false | null | undefined,
        cb?: InlineCallback,
    ) {
        super();

        if (typeof options === "function") {
            cb = options;
            options = {};
            // oxlint-disable-next-line typescript/strict-boolean-expressions -- JavaScript callers may pass any falsy value for no options.
        } else if (!options) {
            options = {};
        }
        this.url = url;
        // oxlint-disable-next-line typescript/no-non-null-assertion -- The callback is required; it may come in place of the options.
        this.cb = cb!;
        this.options = options;
        this._cache = {};
        this._pending = 1;

        const handler = new Cornet(options);
        this.handler = handler;
        this.parser = new Parser(handler, options);

        if (!("images" in options) || options.images) {
            // Inline images
            handler.select(
                "img[src]:not([src^='data:'])",
                (elem: InlineElement) =>
                    this.getDataURI(elem.attribs["src"], (err, uri?) => {
                        if (err) return; // Do nothing
                        elem.attribs["src"] = uri;
                    }),
            );
        }

        if (!("scripts" in options) || options.scripts) {
            // Inline scripts
            handler.select(
                "script[src]:not([src*='google-analytics.com'])",
                (elem: InlineElement) =>
                    this.load(elem.attribs["src"], (err, resp, body) => {
                        if (err) return; // Do nothing
                        if (
                            resp &&
                            resp.headers["content-type"] === "text/html"
                        ) {
                            return; // Also ignore it
                        }

                        elem.children = [
                            {
                                type: ElementType.Text,
                                data: body
                                    .toString("utf-8")
                                    .replace(/<\/script>/gi, "<\\/script>"),
                            },
                        ];
                        delete elem.attribs["src"]; // Remove the attribute
                        this.minifyScript(elem);
                    }),
            );

            // Minify scripts
            handler.select("script:not([src])", (elem: InlineElement) =>
                this.minifyScript(elem),
            );
        }

        if (!("stylesheets" in options) || options.stylesheets) {
            // Inline stylesheets
            handler.select(
                "link[rel=stylesheet][href]",
                (elem: InlineElement) =>
                    this.load(elem.attribs["href"], (err, _resp, body) => {
                        if (err) return; // Do nothing
                        const idx = elem.parent.children.lastIndexOf(elem);
                        // Replace the element
                        elem.parent.children.splice(idx, 1, {
                            type: "tag",
                            name: ElementType.Style,
                            children: [
                                {
                                    type: ElementType.Text,
                                    data: body.toString("utf-8"),
                                },
                            ],
                        });
                        this.processStyleElement(elem.parent.children[idx]);
                    }),
            );
            // Inline url() and @import
            handler.select("style", (elem: InlineElement) =>
                this.processStyleElement(elem),
            );
        }

        this.dom = null;
        handler.on("dom", (dom: InlineNode[]) => {
            this.dom = dom;
            if (!--this._pending) {
                this.done();
            }
        });
    }

    /**
     * Load a resource from the file system, or over HTTP(S).
     *
     * @param path - The resource, relative to the page.
     * @param cb - Called with the resource.
     */
    load(path: string, cb: LoadCallback): void {
        path = resolveUrl(this.url, path);

        const cached = this._cache[path];
        if (path in this._cache && cached !== null) {
            cb.apply(null, cached);
            return;
        }

        this.on(`l ${path}`, cb);

        if (path in this._cache) return;

        this._cache[path] = null;
        this._pending++;

        if (!/^https?:\/\//.test(path)) {
            readFile(path, (err, data) =>
                this.emit(`l ${path}`, err, null, data),
            );
        } else {
            minreq(
                { uri: path, only2xx: true },
                (err: Error | null, resp?: LoadResponse, data?: Buffer) =>
                    this.emit(`l ${path}`, err, resp, data),
            );
        }

        this.on(`l ${path}`, (...loaded: Loaded) => {
            if (--this._pending === 0) {
                this.done();
            } else {
                this._cache[path] = loaded; // Cache it
            }
        });
    }

    /**
     * Write a chunk of the page.
     *
     * @param c - The chunk.
     */
    write(c: string): void {
        this.parser.write(c);
    }

    /**
     * End the page.
     *
     * @param c - A last chunk, if any.
     */
    end(c?: string): void {
        this.parser.end(c);
    }

    /**
     * Call the callback with the page, once it is parsed and all resources
     * are loaded.
     */
    done(): void {
        if (this.dom) {
            this.cb(
                null,
                this.dom
                    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `cornet` builds domhandler 2 nodes, which dom-serializer reads by their fields.
                    .map((node) => getOuterHTML(node as unknown as DomNode))
                    .join(""),
            );
        }
    }

    /**
     * Inline `url()` and `@import` in a style element. Not implemented yet.
     *
     * @param _elem - The style element.
     */
    processStyleElement(_elem: InlineNode): void {
        // TODO
    }

    /**
     * Minify a script element. Not implemented yet.
     *
     * @param _elem - The script element.
     */
    minifyScript(_elem: InlineNode): void {
        // TODO
    }

    /**
     * Load a resource as a data URI.
     *
     * @param path - The resource, relative to the page.
     * @param cb - Called with the data URI.
     */
    getDataURI(path: string, cb: DataURICallback): void {
        this.load(path, (err, res, body) => {
            if (err) cb(err);
            else if (!res || !("content-type" in res.headers)) {
                cb(Error("no content-type was specified"));
            } else {
                cb(
                    null,
                    `data:${res.headers["content-type"]};base64,${body.toString(
                        "base64",
                    )}`,
                );
            }
        });
    }
}

Inline.prototype.writable = true;

export default Inline;
// `require("inline")` returns the class.
export { Inline as "module.exports" };
