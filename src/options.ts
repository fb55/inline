import type { Dispatcher } from "undici";

/**
 * What a page uses a resource for.
 */
export type ResourceKind = "font" | "image" | "media" | "script" | "style";

/**
 * What inline wants to load an address for.
 */
export interface ResourceUse {
    kind: ResourceKind | "page";
}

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
    /**
     * Which resources to inline. All but `"media"`, which stands for audio,
     * video and their `<track>` elements, by default.
     */
    kinds?: readonly ResourceKind[];
    /**
     * Which images of a `srcset` to inline: the one with the largest width or
     * density, or all of them. `"largest"` by default.
     */
    srcset?: "all" | "largest";
    /**
     * Whether links that stay in the page, also those to resources that are not
     * inlined, become full addresses. `true` by default, but `false` for a page
     * that is a file.
     */
    absoluteLinks?: boolean;
    /**
     * Whether each content security policy in a `<meta>` stays, also if it
     * blocks what is inlined. `false` by default.
     */
    keepPolicies?: boolean;
    /** The encoding of the page that its `Content-Type` names, if any. */
    charset?: string;
    /** The milliseconds a resource may take. 30,000 by default. */
    timeout?: number;
    /** Stops loading, and rejects with the signal's reason. */
    signal?: AbortSignal;
    /**
     * Decides about the address of each resource, and about each redirect that
     * inline follows, before the request. An address that is not allowed
     * counts as a failure.
     */
    allow?: (address: URL, use: ResourceUse) => Promise<boolean> | boolean;
    /**
     * Whether what the page uses may be at `file:` addresses. By default, only
     * if the page itself is a file.
     */
    files?: boolean;
    /**
     * Answers instead of a request or a file. Return `undefined` to let inline
     * load the address. Not asked about `file:` addresses the page may not use.
     */
    load?: (
        address: URL,
        use: ResourceUse & { signal: AbortSignal },
    ) => Promise<Response | undefined> | Response | undefined;
    /** The most bytes a resource may have. 100 MiB by default. */
    maxSize?: number;
    /**
     * The most bytes all resources may have together, counting each use.
     * 256 MiB by default. What does not fit counts as a failure.
     */
    maxTotalSize?: number;
    /** Reject if a resource cannot be inlined, instead of leaving a link. */
    strict?: boolean;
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
