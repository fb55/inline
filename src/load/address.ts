/**
 * Give the credentials of an address to another one on the same server, as
 * browsers do.
 *
 * @param address - The address that gets them, unless it has its own.
 * @param source - The address that may have some.
 */
export function shareCredentials(address: URL, source: URL): void {
    if (address.origin === source.origin && address.username === "") {
        address.username = source.username;
        address.password = source.password;
    }
}

/**
 * Remove what must not end up in the result, or in a list of failures.
 *
 * @param address - The address of a resource.
 * @returns The address, without its credentials and its fragment.
 */
export function cleanAddress(address: URL): URL {
    const url = new URL(address);
    url.username = "";
    url.password = "";
    url.hash = "";
    return url;
}
