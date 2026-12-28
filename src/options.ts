import type { Dispatcher } from "undici";

/**
 * What a page uses a resource for.
 */
export type ResourceKind = "image" | "script" | "style";

/**
 * A resource that is not in the result, because it could not be loaded.
 */
export interface LoadFailure {
    /** The address of the resource, without credentials. */
    address: string;
    /** What the page uses it for. */
    kind: ResourceKind;
    /** What went wrong. */
    error: Error;
}

/**
 * Options for {@link InlineStream}.
 */
export interface InlineOptions {
    /** Which resources to inline. All kinds by default. */
    kinds?: readonly ResourceKind[];
    /** The encoding of the page that its `Content-Type` names, if any. */
    charset?: string;
    /** The milliseconds a resource may take. 30,000 by default. */
    timeout?: number;
    /** Stops loading, and rejects with the signal's reason. */
    signal?: AbortSignal;
    /** What undici sends requests with. Its global dispatcher by default. */
    dispatcher?: Dispatcher;
}

/**
 * Options for {@link inline}.
 */
export interface PageOptions extends InlineOptions {
    /** The page, if it is at hand. Otherwise inline loads it. */
    html?: string | Uint8Array;
}
