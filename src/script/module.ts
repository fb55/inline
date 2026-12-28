import { toDataUrl } from "../encode/data-url.js";
import { decodeText } from "../encode/decode.js";
import { isJavaScript } from "../encode/media-type.js";
import { checkIntegrity } from "../load/integrity.js";
import type { Loader, Loading } from "../load/loader.js";
import type { Resource } from "../load/resource.js";

/**
 * Check that a response can be a module.
 *
 * @param module - The response.
 * @param isJson - Whether it is imported as JSON.
 */
function checkModule({ essence }: Resource, isJson: boolean): void {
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
}

/**
 * A module, or JSON that one imports.
 */
export class Module {
    /** Settles once the module is there, and what it imports is on its way. */
    readonly ready: Promise<void>;
    readonly #loading: Loading;
    readonly #isJson: boolean;
    /** Writes the script, if it could be loaded. */
    #printScript: (() => string) | undefined;

    /**
     * @param source - The module.
     * @param loader - Loads it.
     * @param move - Gives a script the addresses it needs, and loads what it
     *   imports.
     */
    constructor(
        { address, integrity, isJson }: ModuleSource,
        loader: Loader,
        move: (code: string, base: URL) => () => string,
    ) {
        this.#isJson = isJson;
        this.#loading = loader.load(address, "script", (resource) => {
            checkModule(resource, isJson);
            checkIntegrity(resource, integrity);
        });
        this.ready = this.#read(move);
    }

    /**
     * Whether the module goes into the page. Known once it is ready.
     *
     * @returns Whether it could be loaded.
     */
    get isInlined(): boolean {
        return this.#printScript !== undefined;
    }

    /** Count the module towards what the page may use. */
    take(): void {
        if (!this.#loading.take()) this.#printScript = undefined;
    }

    /**
     * Write the module.
     *
     * @returns The module as a `data:` address. Browsers read it as UTF-8.
     */
    print(): string {
        const type = this.#isJson ? "application/json" : "text/javascript";
        return toDataUrl(type, this.#printScript?.() ?? "");
    }

    async #read(
        move: (code: string, base: URL) => () => string,
    ): Promise<void> {
        const resource = await this.#loading.ready;
        if (!resource) return;
        const code = decodeText(resource.body, "utf-8", "utf-8");
        this.#printScript = this.#isJson
            ? () => code
            : move(code, resource.address);
    }
}
