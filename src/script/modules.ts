import type { Page } from "../page/page.js";
import type { Tag } from "../page/tag.js";
import { printAddress, printString } from "./address.js";
import { ImportMap } from "./import-map.js";
import { findImports } from "./imports.js";
import { Module, type ModuleSource } from "./module.js";
import { addStart } from "./start.js";

/** What to do with a script. */
export interface MoveOptions {
    isModule: boolean;
    /** Whether to inline what it imports. */
    loads: boolean;
    /** The address of a module as the page or a script has it. */
    written?: string | undefined;
}

/**
 * Order the entries of a map by key.
 *
 * @param map - The map, in the order in which files arrived.
 * @returns The entries, in the same order each time.
 */
function sort<Value>(map: ReadonlyMap<string, Value>): [string, Value][] {
    return [...map].toSorted(([left], [right]) => (left < right ? -1 : 1));
}

/**
 * The modules of a page. Each becomes a `data:` address in an import map, and
 * scripts import them by name.
 */
export class Modules {
    /** Whether there has to be an import map. */
    isUsed = false;
    /** The `nonce` of the scripts, which the import map needs too. */
    nonce: string | undefined;
    /** The import maps of the page. */
    readonly #map = new ImportMap();
    readonly #page: Page;
    /** All modules by address, and by how they are checked. */
    readonly #modules = new Map<string, Module>();
    /** Settles once all of them are ready, as far as they are known. */
    #ready: Promise<unknown> = Promise.resolve();
    /** What scripts import, by its link. */
    readonly #imported = new Map<string, URL>();
    /** What inline adds to the import map, by name. Empty until it is written. */
    readonly #added = new Map<string, string>();
    #isPrinted = false;

    /**
     * @param page - The page.
     */
    constructor(page: Page) {
        this.#page = page;
    }

    /**
     * Add an import map of the page.
     *
     * @param text - The map, as JSON.
     */
    addMap(text: string): void {
        this.#map.add(text, this.#page.base);
        this.isUsed = true;
        this.#page.changesText = true;
    }

    /**
     * Load the module of an element.
     *
     * @param address - The address.
     * @param tag - The element.
     * @returns Writes the script that imports the module, once all modules are
     *   ready. There is none if the module could not be loaded.
     */
    loadEntry(address: URL, tag: Tag): () => string | undefined {
        const module = this.#load({
            address,
            integrity: tag.get("integrity") ?? this.#map.findIntegrity(address),
            isJson: false,
            written: tag.get("src"),
        });
        return () =>
            module.isInlined
                ? `import ${this.#printName(address)};`
                : undefined;
    }

    /**
     * Give a script the addresses it needs to run in the page.
     *
     * @param code - The script.
     * @param base - The address of the script.
     * @param options - What to do with it.
     * @returns Writes the script, once all modules are ready. `undefined` if
     *   nothing in it changes.
     */
    move(
        code: string,
        base: URL,
        { isModule, loads, written }: MoveOptions,
    ): (() => string) | undefined {
        const references = findImports(code, isModule);
        const usesMeta = references.some(
            ({ specifier }) => specifier === undefined,
        );
        const imports = references.flatMap(
            ({ end, isJson, specifier, start }) => {
                const address =
                    specifier === undefined
                        ? null
                        : this.#map.resolve(specifier, base);
                if (!address) return [];
                this.#imported.set(this.#link(address), address);
                // Others, such as `node:`, only work outside of browsers.
                const schemes = [base.protocol, "file:", "http:", "https:"];
                if (loads && schemes.includes(address.protocol)) {
                    const integrity = this.#map.findIntegrity(address);
                    // A relative one goes by the script around it.
                    const isNear = specifier?.startsWith(".") === true;
                    const name = isNear ? written : specifier;
                    this.#load({ address, integrity, isJson, written: name });
                }
                return [{ address, end, start }];
            },
        );
        if (imports.length === 0 && !usesMeta) return undefined;
        this.#page.changesText = true;
        return () => {
            let result = "";
            let position = 0;
            for (const { address, end, start } of imports) {
                result +=
                    code.slice(position, start) + this.#printName(address);
                position = end;
            }
            result += code.slice(position);
            if (!usesMeta) return result;
            const address = printAddress(
                this.#page.link(base, written),
                "globalThis",
            );
            return addStart(result, `import.meta.url=${address};`);
        };
    }

    /** Wait for all modules, also those that others import. */
    async wait(): Promise<void> {
        let ready: unknown;
        // More can come on the way.
        while (ready !== this.#ready) {
            ready = this.#ready;
            // oxlint-disable-next-line no-await-in-loop -- They all load at the same time already.
            await ready;
        }
    }

    /**
     * Write the import map, once all modules are ready.
     *
     * @param isRemoved - Remove the element once the browser has read it.
     * @returns The element, or nothing if the page has it already or needs
     *   none.
     */
    print(isRemoved: boolean): string {
        if (this.#isPrinted) return "";
        this.#isPrinted = true;
        return this.#printMap(isRemoved);
    }

    #printMap(isRemoved: boolean): string {
        for (const [link, address] of sort(this.#imported)) {
            const name = this.#name(address);
            if (name !== link) this.#added.set(name, link);
        }
        const inlined = new Map<string, Module>();
        const seen = new Set<string>();
        for (const [, module] of sort(this.#modules)) {
            const name = this.#name(module.address);
            module.take();
            if (module.isInlined && !inlined.has(name)) {
                const address = module.print();
                // Two modules with the same text are still two modules.
                this.#added.set(
                    name,
                    seen.has(address) ? `${address}#${inlined.size}` : address,
                );
                seen.add(address);
                inlined.set(name, module);
            }
        }
        const map = this.#map.print(
            this.#added,
            (address) => this.#link(address),
            (address) => {
                const name = this.#name(address);
                return inlined
                    .get(name)
                    ?.printAlias(printString(name), this.#added.get(name));
            },
        );
        if (map === undefined) return "";
        const nonce =
            this.nonce === undefined
                ? ""
                : ` nonce="${this.nonce.replaceAll('"', "&quot;")}"`;
        // Without scripts, both stay, but not in place of what a slot shows.
        const attributes = isRemoved
            ? ` slot="inline-importmap"${nonce}`
            : nonce;
        const remove = isRemoved
            ? `<script${attributes}>document.currentScript.previousSibling.remove();document.currentScript.remove()</script>`
            : "";
        return `<script type="importmap"${attributes}>${map}</script>${remove}`;
    }

    /**
     * Load a module, unless it is there already.
     *
     * @param source - The module.
     * @returns The module.
     */
    #load(source: ModuleSource): Module {
        this.isUsed = true;
        // Each element and import checks the module on its own.
        const key = `${source.isJson} ${source.integrity} ${source.address.href}`;
        const known = this.#modules.get(key);
        // If scripts name a module in two ways, the root of the server counts,
        // whichever comes first. What it imports follows.
        const link = this.#page.link(source.address, source.written);
        const isRooted = link.startsWith("/");
        if (known && (known.isRooted || !isRooted)) return known;
        const module = known ?? new Module(source, this.#page.loader);
        module.isRooted = isRooted;
        this.#modules.set(key, module);
        const ready = module.read((code, base) =>
            this.move(code, base, {
                isModule: true,
                loads: true,
                written: source.written,
            }),
        );
        this.#ready = Promise.all([this.#ready, ready]);
        return module;
    }

    /**
     * Write what a script imports.
     *
     * @param address - Where it is.
     * @returns An expression for its name if the import map has it, or else for
     *   its address. Only an `import()` can have one that is not a string.
     */
    #printName(address: URL): string {
        const name = this.#name(address);
        return this.#added.has(name)
            ? printString(name)
            : printAddress(this.#link(address), "globalThis");
    }

    /**
     * Name a module in the import map.
     *
     * @param address - Where it is.
     * @returns Its address, so that scripts can put it together, unless that
     *   stands for something else.
     */
    #name(address: URL): string {
        const link = this.#link(address);
        // A relative address means something else in every module.
        return URL.canParse(link) && !this.#map.has(address)
            ? link
            : `inline:${link}`;
    }

    /**
     * Write an address for a script or the import map.
     *
     * @param address - The address.
     * @returns The address. If it is relative, it starts with a dot.
     */
    #link(address: URL): string {
        // On the web, scripts and import maps compare full addresses.
        const link =
            address.protocol === "file:"
                ? this.#page.link(address)
                : address.href;
        return URL.canParse(link) || /^\.{1,2}\//u.test(link)
            ? link
            : `./${link}`;
    }
}
