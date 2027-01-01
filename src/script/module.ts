import { toDataUrl } from "../encode/data-url.js";
import { decodeText } from "../encode/decode.js";
import { isJavaScript } from "../encode/media-type.js";
import { checkIntegrity } from "../load/integrity.js";
import type { Loader, Loading } from "../load/loader.js";
import type { Resource } from "../load/resource.js";
import { hasDefault } from "./imports.js";

/**
 * Check that a response can be a module.
 *
 * @param module - The response.
 * @param isJson - Whether it is imported as JSON.
 */
function checkModule({ essence, isMissing }: Resource, isJson: boolean): void {
    // Unlike other scripts, browsers do not run a module without a type.
    if (isMissing) throw new TypeError("The module has no type");
    const isRight = isJson
        ? /^(?:application|text)\/json$|\+json$/u.test(essence)
        : isJavaScript(essence);
    if (!isRight && essence !== "") {
        throw new TypeError(`The type of the module is ${essence}`);
    }
}

/** Where a module is, and how it is loaded. */
export interface ModuleSource {
    address: URL;
    /** Whether it is imported as JSON. */
    isJson: boolean;
    integrity: string | undefined;
    /** Its address as the page or a script has it. */
    written: string | undefined;
}

/**
 * A module, or JSON that one imports.
 */
export class Module {
    readonly address: URL;
    /** Settles once the module is there, and what it imports is on its way. */
    readonly ready: Promise<void>;
    /** Whether the module goes into the page. Known once it is taken. */
    isInlined = false;
    readonly #loading: Loading;
    readonly #isJson: boolean;
    #code = "";
    /** Writes the script, if something in it changes. */
    #move: (() => string) | undefined;

    /**
     * @param source - The module.
     * @param loader - Loads it.
     * @param move - Gives a script the addresses it needs, and loads what it
     *   imports.
     */
    constructor(
        { address, integrity, isJson }: ModuleSource,
        loader: Loader,
        move: (code: string, base: URL) => (() => string) | undefined,
    ) {
        this.address = address;
        this.#isJson = isJson;
        this.#loading = loader.load(address, "script", (resource) => {
            checkModule(resource, isJson);
            checkIntegrity(resource, integrity);
        });
        this.ready = this.#read(move);
    }

    /** Count the module towards what the page may use. */
    take(): void {
        this.isInlined = this.#loading.take() !== undefined;
    }

    /**
     * Write the module.
     *
     * @returns The module as a `data:` address. Browsers read it as UTF-8.
     */
    print(): string {
        const type = this.#isJson ? "application/json" : "text/javascript";
        return toDataUrl(type, this.#move?.() ?? this.#code);
    }

    /**
     * Write a module that has what this one exports, so that a second name
     * doesn't need a second copy.
     *
     * @param name - What scripts import this one by, as a string of a script.
     * @param address - What the import map has under that name.
     * @returns The module as a `data:` address. JSON has no way to pass its
     *   value on, so it is written again, if it still fits.
     */
    printAlias(name: string, address?: string): string | undefined {
        if (this.#isJson) return this.#loading.take() && address;
        const rest = hasDefault(this.#code)
            ? `export{default}from${name};`
            : "";
        return toDataUrl("text/javascript", `export*from${name};${rest}`);
    }

    async #read(
        move: (code: string, base: URL) => (() => string) | undefined,
    ): Promise<void> {
        const resource = await this.#loading.ready;
        if (!resource) return;
        this.#code = decodeText(resource.body, "utf-8", "utf-8");
        if (this.#isJson) return;
        const base = new URL(resource.address);
        base.hash ||= this.address.hash;
        this.#move = move(this.#code, base);
    }
}
