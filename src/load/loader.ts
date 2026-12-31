import type { InlineOptions, LoadFailure, ResourceKind } from "../options.js";
import { cleanAddress, shareCredentials } from "./address.js";
import { loadFile } from "./file.js";
import { loadHttp } from "./http.js";
import type { Resource } from "./resource.js";

/** The most bytes a resource may have, after decompression. */
const MAX_SIZE = 100 * 1024 * 1024;

/** What browsers send for each kind, so that servers choose the same file. */
const accepted = {
    image: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
    page: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
    script: "*/*",
    style: "text/css,*/*;q=0.1",
};

/**
 * A resource on its way.
 */
export interface Loading {
    /** Resolves to `undefined` if the resource could not be loaded. */
    ready: Promise<Resource | undefined>;
    /**
     * Take the resource, once it is ready. If there is none, that goes on the
     * list of failures. Called in the order of the page.
     */
    take: () => Resource | undefined;
}

/**
 * Loads what a page uses: each address once, and a few at a time.
 */
export class Loader {
    readonly failures: LoadFailure[] = [];
    readonly #options: InlineOptions;
    readonly #page: URL;
    readonly #resources = new Map<string, Promise<Resource>>();
    readonly #allowsFiles: boolean;
    readonly #failed = new Set<string>();
    /** Resources that wait for a free place, in order. */
    readonly #waiting = new Set<() => void>();
    readonly #controller = new AbortController();
    readonly #signal: AbortSignal;
    /** How many more resources can load right now. */
    #free = 8;

    /**
     * @param address - The address of the page.
     * @param options - The options of the caller.
     */
    constructor(address: URL, options: InlineOptions) {
        this.#page = address;
        this.#allowsFiles = address.protocol === "file:";
        this.#options = options;
        this.#signal = AbortSignal.any([
            this.#controller.signal,
            ...(options.signal ? [options.signal] : []),
        ]);
    }

    /**
     * Load the page itself.
     *
     * @param address - The address of the page.
     * @returns The page.
     */
    loadPage(address: URL): Promise<Resource> {
        return this.#load(address, "page");
    }

    /**
     * Load a resource of the page.
     *
     * @param address - The address of the resource.
     * @param kind - What the page uses it for.
     * @param check - Throws if the page cannot use the resource.
     * @returns The resource, on its way.
     */
    load(
        address: URL,
        kind: ResourceKind,
        check?: (resource: Resource) => void,
    ): Loading {
        const url = new URL(address);
        url.hash = "";
        shareCredentials(url, this.#page);
        // Servers may answer each `Accept` header with another file.
        const key = `${kind} ${url.href}`;
        let resource = this.#resources.get(key);
        if (!resource) {
            resource = this.#start(url, kind);
            this.#resources.set(key, resource);
        }
        let result: Resource | Error = new Error("Not loaded yet");

        /**
         * Keep the resource, or why there is none.
         *
         * @param loading - The resource.
         * @returns The resource, if there is one.
         */
        async function settle(
            loading: Promise<Resource>,
        ): Promise<Resource | undefined> {
            try {
                const loaded = await loading;
                check?.(loaded);
                result = loaded;
                return loaded;
            } catch (error) {
                result =
                    error instanceof Error ? error : new Error(String(error));
                return undefined;
            }
        }

        return {
            ready: settle(resource),
            take: () =>
                result instanceof Error
                    ? this.#fail(cleanAddress(url).href, kind, result)
                    : result,
        };
    }

    /** Stop everything that is still loading. */
    close(): void {
        this.#controller.abort();
    }

    #fail(address: string, kind: ResourceKind, error: Error): undefined {
        const key = `${kind} ${address}`;
        if (this.#failed.has(key)) return;
        this.#failed.add(key);
        this.failures.push({ address, error, kind });
    }

    /**
     * Load a resource of the page, once there is a free place.
     *
     * @param address - The address.
     * @param kind - What the page uses it for.
     * @returns The resource.
     */
    async #start(address: URL, kind: ResourceKind): Promise<Resource> {
        await this.#enter();
        try {
            return await this.#load(address, kind);
        } finally {
            this.#leave();
        }
    }

    async #load(address: URL, kind: ResourceKind | "page"): Promise<Resource> {
        const signal = AbortSignal.any([
            this.#signal,
            AbortSignal.timeout(this.#options.timeout ?? 30_000),
        ]);
        signal.throwIfAborted();
        const resource = await this.#request(address, kind, signal);
        return { ...resource, address: cleanAddress(resource.address) };
    }

    async #request(
        address: URL,
        kind: ResourceKind | "page",
        signal: AbortSignal,
    ): Promise<Resource> {
        if (address.protocol === "file:") {
            if (!this.#allowsFiles) {
                throw new Error("The page may not use files");
            }
            return loadFile(address, { maxSize: MAX_SIZE, signal });
        }
        if (!["http:", "https:"].includes(address.protocol)) {
            throw new Error(`inline cannot load ${address.protocol} addresses`);
        }
        return loadHttp(address, {
            accept: accepted[kind],
            dispatcher: this.#options.dispatcher,
            maxSize: MAX_SIZE,
            signal,
        });
    }

    /** Wait for a free place. */
    async #enter(): Promise<void> {
        if (this.#free > 0) {
            this.#free--;
            return;
        }
        // oxlint-disable-next-line promise/avoid-new -- `#leave` calls it.
        await new Promise<void>((resolve) => {
            this.#waiting.add(resolve);
        });
    }

    /** Give the place to the next in line. */
    #leave(): void {
        for (const enterNext of this.#waiting) {
            this.#waiting.delete(enterNext);
            enterNext();
            return;
        }
        this.#free++;
    }
}
