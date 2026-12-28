import type { Page } from "../page/page.js";
import { printAddress } from "./address.js";
import { ImportMap } from "./import-map.js";
import { type ScriptReference, findImports } from "./imports.js";
import { Module, type ModuleSource } from "./module.js";

/**
 * Write a string for a script inside a page.
 *
 * @param text - The text.
 * @returns The string, in quotes.
 */
function printString(text: string): string {
    return JSON.stringify(text).replaceAll("<", String.raw`\u003C`);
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
    /** All modules by name. */
    readonly #modules = new Map<string, Module>();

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
    }

    /**
     * Load the module of an element.
     *
     * @param address - The address.
     * @param integrity - The integrity attribute.
     * @returns Writes the script that imports the module, once all modules are
     *   ready. There is none if the module could not be loaded.
     */
    loadEntry(address: URL, integrity?: string): () => string | undefined {
        const { module, name } = this.#load({
            address,
            integrity: integrity ?? this.#map.findIntegrity(address),
            isJson: false,
        });
        return () =>
            module.isInlined ? `import ${printString(name)};` : undefined;
    }

    /**
     * Give a script the addresses it needs to run in the page.
     *
     * @param code - The script.
     * @param base - The address of the script.
     * @param loads - Whether to inline what it imports.
     * @returns Writes the script, once all modules are ready. `undefined` if
     *   nothing in it changes.
     */
    move(code: string, base: URL, loads: boolean): (() => string) | undefined {
        const parts = findImports(code).flatMap((reference) => {
            const print = this.#moveReference(reference, base, loads);
            return print ? [{ print, reference }] : [];
        });
        if (parts.length === 0) return undefined;
        return () => {
            let result = "";
            let position = 0;
            for (const { print, reference } of parts) {
                result += code.slice(position, reference.start) + print();
                position = reference.end;
            }
            return result + code.slice(position);
        };
    }

    /** Wait for all modules, also those that others import. */
    async wait(): Promise<void> {
        // The list grows on the way.
        for (const { ready } of this.#modules.values()) {
            // oxlint-disable-next-line no-await-in-loop -- They all load at the same time already.
            await ready;
        }
    }

    /**
     * Write the import map, once all modules are ready.
     *
     * @returns The element, or nothing if the page needs none.
     */
    print(): string {
        for (const module of this.#modules.values()) module.take();
        const addresses = new Map<string, string>();
        const seen = new Set<string>();
        for (const [name, module] of this.#modules) {
            if (module.isInlined) {
                const address = module.print();
                // Two modules with the same text are still two modules.
                addresses.set(
                    name,
                    seen.has(address)
                        ? `${address}#${addresses.size}`
                        : address,
                );
                seen.add(address);
            }
        }
        const map = this.#map.print(addresses, (address) =>
            this.#link(address),
        );
        if (map === undefined) return "";
        const nonce =
            this.nonce === undefined
                ? ""
                : ` nonce="${this.nonce.replaceAll('"', "&quot;")}"`;
        return `<script type="importmap"${nonce}>${map}</script>`;
    }

    /**
     * Load a module, unless it is there already.
     *
     * @param source - The module.
     * @returns The module, and what it is called in the import map.
     */
    #load(source: ModuleSource): { module: Module; name: string } {
        this.isUsed = true;
        const link = this.#link(source.address);
        // A relative address means something else in every module.
        const name = URL.canParse(link) ? link : `inline:${link}`;
        let module = this.#modules.get(name);
        if (!module) {
            module = new Module(
                source,
                this.#page.loader,
                (code, base) => this.move(code, base, true) ?? (() => code),
            );
            this.#modules.set(name, module);
        }
        return { module, name };
    }

    #moveReference(
        { isJson, specifier }: ScriptReference,
        base: URL,
        loads: boolean,
    ): (() => string) | undefined {
        if (specifier === undefined) {
            return () => printAddress(this.#page.link(base));
        }
        const address = this.#map.resolve(specifier, base);
        if (!address) return undefined;
        const link = this.#link(address);
        if (!loads || !/^(?:file|https?):$/u.test(address.protocol)) {
            return () => printString(link);
        }
        const integrity = this.#map.findIntegrity(address);
        const { module, name } = this.#load({ address, integrity, isJson });
        const full = URL.canParse(link) ? link : address.href;
        return () => printString(module.isInlined ? name : full);
    }

    /**
     * Write an address for a script or the import map.
     *
     * @param address - The address.
     * @returns The address. If it is relative, it starts with a dot.
     */
    #link(address: URL): string {
        const link = this.#page.link(address);
        return URL.canParse(link) || link.startsWith(".") ? link : `./${link}`;
    }
}
