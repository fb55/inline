import type { MediaType } from "../encode/media-type.js";

/**
 * A resource, loaded.
 */
export interface Resource extends MediaType {
    /** Where it came from, after redirects. */
    address: URL;
    body: Uint8Array;
}
