import type { Page } from "../page/page.js";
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
    /**
     * `/` if a script of the page names a module from the root of its server.
     * Then no module goes by the path of the page.
     */
    #root = "";
    /** The import maps of the page. */
    readonly #map = new ImportMap();
    readonly #page: Page;
    /** All modules by address, and by how they are checked. */
    readonly #modules = new Map<string, Module>();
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
     * @param written - How the page names it.
     * @param integrity - The integrity attribute.
     * @returns Writes the script that imports the module, once all modules are
     *   ready. There is none if the module could not be loaded.
     */
    loadEntry(
        address: URL,
        written?: string,
        integrity?: string,
    ): () => string | undefined {
        this.#findRoot(address, written);
        const module = this.#load({
            address,
            integrity: integrity ?? this.#map.findIntegrity(address),
            isJson: false,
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
        { isModule, loads }: MoveOptions,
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
                this.#findRoot(address, specifier);
                this.#imported.set(this.#link(address), address);
                // Others, such as `node:`, only work outside of browsers.
                const schemes = [base.protocol, "file:", "http:", "https:"];
                if (loads && schemes.includes(address.protocol)) {
                    const integrity = this.#map.findIntegrity(address);
                    this.#load({ address, integrity, isJson });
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
                this.#page.link(base, this.#root),
                "globalThis",
            );
            return addStart(result, `import.meta.url=${address};`);
        };
    }

    /** Wait for all modules, also those that others import. */
    async wait(): Promise<void> {
        // The list grows on the way.
        for (const module of this.#modules.values()) {
            // oxlint-disable-next-line no-await-in-loop -- They all load at the same time already.
            await module.ready;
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
        for (const [link, address] of this.#imported) {
            const name = this.#name(address);
            if (name !== link) this.#added.set(name, link);
        }
        const inlined = new Map<string, Module>();
        const seen = new Set<string>();
        for (const module of this.#modules.values()) {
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

    #findRoot(address: URL, written?: string): void {
        if (this.#page.link(address, written).startsWith("/")) this.#root = "/";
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
        let module = this.#modules.get(key);
        if (!module) {
            module = new Module(source, this.#page.loader, (code, base) =>
                this.move(code, base, { isModule: true, loads: true }),
            );
            this.#modules.set(key, module);
        }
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
