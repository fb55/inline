import { Readable } from "node:stream";

import { parseMediaType } from "../encode/media-type.js";
import type { InlineOptions, LoadFailure, ResourceKind } from "../options.js";
import { cleanAddress, shareCredentials } from "./address.js";
import { type BodyOptions, drop, readBody } from "./body.js";
import { loadFile } from "./file.js";
import { loadHttp } from "./http.js";
import type { Resource } from "./resource.js";

const MIB = 1024 * 1024;

/** The most often a page may use resources. Small ones can add up too. */
const MAX_USES = 100_000;
const TOO_LARGE = "The result would be too large";

/** What browsers send for each kind, so that servers choose the same file. */
const accepted = {
    font: "*/*",
    image: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
    media: "*/*",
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
     *
     * @param size - The bytes it takes, if they are not those of its body.
     */
    take: (size?: number) => Resource | undefined;
}

/**
 * Loads what a page uses: each address once, and a few at a time.
 */
export class Loader {
    readonly failures: LoadFailure[] = [];
    readonly #options: InlineOptions;
    readonly #maxSize: number;
    readonly #maxTotalSize: number;
    /** The bytes that arrived, also of what failed, and those of all uses. */
    #loaded = 0;
    #used = 0;
    /** The bytes that were checked, for each use, also of what was no good. */
    #checked = 0;
    #uses = 0;
    readonly #page: URL;
    readonly #resources = new Map<string, Promise<Resource>>();
    /** What loads, or may load later: `undefined` if there is nothing. */
    readonly #loading: Promise<unknown>[] = [];
    #allowsFiles: boolean;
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
        this.#allowsFiles = options.files ?? address.protocol === "file:";
        this.#options = options;
        this.#maxSize = options.maxSize ?? 100 * MIB;
        this.#maxTotalSize = options.maxTotalSize ?? 256 * MIB;
        // Nothing is larger than `NaN`, so it would be no limit at all.
        if (Number.isNaN(this.#maxSize + this.#maxTotalSize)) {
            throw new RangeError("A size limit is not a number");
        }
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
    async loadPage(address: URL): Promise<Resource> {
        const page = await this.#load(address, "page");
        // The caller can answer with a page of the web.
        this.#allowsFiles =
            this.#options.files ?? page.address.protocol === "file:";
        return page;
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
        const settle = async (
            loading: Promise<Resource>,
        ): Promise<Resource | undefined> => {
            try {
                const loaded = await loading;
                // Of other files, only the type is checked.
                if (kind === "script" || kind === "style") {
                    this.#countCheck(loaded.body.length);
                }
                check?.(loaded);
                result = loaded;
                return loaded;
            } catch (error) {
                result =
                    error instanceof Error ? error : new Error(String(error));
                return undefined;
            }
        };

        const ready = settle(resource);
        this.#loading.push(ready);
        return {
            ready,
            take: (size) => this.#take({ address: url, kind }, result, size),
        };
    }

    /**
     * Note that the page does not get a resource, or reject in strict mode.
     *
     * @param address - The address.
     * @param kind - What the page uses it for.
     * @param error - The reason.
     */
    fail(address: URL, kind: ResourceKind, error: Error): void {
        const { href } = cleanAddress(address);
        if (this.#options.strict === true) {
            this.#options.signal?.throwIfAborted();
            throw new Error(`Cannot inline ${href}: ${error.message}`, {
                cause: error,
            });
        }
        const key = `${kind} ${href} ${error.message}`;
        if (this.#failed.has(key)) return;
        this.#failed.add(key);
        this.failures.push({ address: href, error, kind });
    }

    /**
     * Have {@link hasResources} wait for a resource that may only load later.
     *
     * @param ready - Resolves with the resource, if there is one.
     */
    expect(ready: Promise<unknown>): void {
        this.#loading.push(ready);
    }

    /**
     * Wait until one of the resources so far is there.
     *
     * @returns Whether there is one that the page can use.
     */
    async hasResources(): Promise<boolean> {
        const found = this.#loading.map(async (ready) => {
            if ((await ready) === undefined) throw new Error("Not loaded");
            return true;
        });
        return Promise.any(found).catch(() => false);
    }

    /** Stop everything that is still loading. */
    close(): void {
        this.#controller.abort();
    }

    /**
     * Make sure that a page cannot have a file checked again and again.
     *
     * @param size - The bytes to check.
     */
    #countCheck(size: number): void {
        if (this.#checked + size > this.#maxTotalSize) {
            throw new RangeError(TOO_LARGE);
        }
        this.#checked += size;
    }

    /**
     * Use a resource once more, if there is one and it fits.
     *
     * @param use - The address, and what the page uses it for.
     * @param result - The resource, or why there is none.
     * @param size - The bytes it takes, if they are not those of its body.
     * @returns The resource, or `undefined` after noting a failure.
     */
    #take(
        { address, kind }: { address: URL; kind: ResourceKind },
        result: Resource | Error,
        size?: number,
    ): Resource | undefined {
        if (result instanceof Error) {
            this.fail(address, kind, result);
            return undefined;
        }
        const used = this.#used + (size ?? result.body.length);
        // An import takes nothing first, and its text once that is known.
        const uses = this.#uses + ((size ?? 0) === 0 ? 1 : 0);
        if (used > this.#maxTotalSize || uses > MAX_USES) {
            this.fail(address, kind, new RangeError(TOO_LARGE));
            return undefined;
        }
        this.#used = used;
        this.#uses = uses;
        return result;
    }

    /**
     * Load a resource of the page, once there is a free place, unless there is
     * too much already.
     *
     * @param address - The address.
     * @param kind - What the page uses it for.
     * @returns The resource.
     */
    async #start(address: URL, kind: ResourceKind): Promise<Resource> {
        if (this.#resources.size >= MAX_USES) throw new RangeError(TOO_LARGE);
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
        // The caller's functions may not listen to the signal.
        const { promise: aborted, reject } = Promise.withResolvers<never>();
        function abort(): void {
            reject(signal.reason);
        }
        signal.addEventListener("abort", abort);
        try {
            const resource = await Promise.race([
                this.#request(address, kind, signal),
                aborted,
            ]);
            return { ...resource, address: cleanAddress(resource.address) };
        } finally {
            signal.removeEventListener("abort", abort);
        }
    }

    async #request(
        address: URL,
        kind: ResourceKind | "page",
        signal: AbortSignal,
    ): Promise<Resource> {
        const options: BodyOptions = {
            count: (size) => {
                if (kind === "page") return;
                this.#loaded += size;
                if (this.#loaded > this.#maxTotalSize) {
                    // Also ends what else is loading, or waits.
                    this.#controller.abort(new RangeError(TOO_LARGE));
                }
            },
            maxSize: this.#maxSize,
            signal,
        };
        // The option is about what the page uses.
        if (
            address.protocol === "file:" &&
            kind !== "page" &&
            !this.#allowsFiles
        ) {
            throw new Error("The page may not use files");
        }
        await this.#check(address, kind);
        signal.throwIfAborted();
        const response = await this.#options.load?.(new URL(address), {
            kind,
            signal,
        });
        if (response) return this.#readResponse(address, response, options);
        signal.throwIfAborted();
        if (address.protocol === "file:") {
            return loadFile(address, options);
        }
        if (!["http:", "https:"].includes(address.protocol)) {
            throw new Error(`inline cannot load ${address.protocol} addresses`);
        }
        return loadHttp(address, {
            ...options,
            accept: accepted[kind],
            check: (next) => this.#check(next, kind),
            dispatcher: this.#options.dispatcher,
        });
    }

    async #check(address: URL, kind: ResourceKind | "page"): Promise<void> {
        const options = this.#options;
        if (
            options.allow &&
            !(await options.allow(new URL(address), { kind }))
        ) {
            throw new Error("The address is not allowed");
        }
    }

    async #readResponse(
        requested: URL,
        response: Response,
        options: BodyOptions,
    ): Promise<Resource> {
        // One that the caller made has no address, and may have no type.
        const isMade = response.url === "";
        const address = isMade ? requested : new URL(response.url);
        // Cancels the body once nothing waits for it any more.
        const body = response.body
            ? Readable.fromWeb(response.body, { signal: options.signal })
            : Readable.from([]);
        if (!response.ok) {
            drop(body);
            throw new Error(`The loader answered ${response.status}`);
        }
        return {
            ...parseMediaType(
                response.headers.get("content-type") ??
                    (isMade ? undefined : ""),
                address,
            ),
            address,
            body: await readBody(
                body,
                options,
                Number(response.headers.get("content-length")),
            ),
        };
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
