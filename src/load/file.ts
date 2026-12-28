import { open } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { parseMediaType } from "../encode/media-type.js";
import type { Resource } from "./resource.js";

/**
 * Load a file.
 *
 * @param address - The `file:` address.
 * @param maxSize - The most bytes it may have.
 * @returns The file.
 */
export async function loadFile(
    address: URL,
    maxSize: number,
): Promise<Resource> {
    // On Windows, such an address would connect to another machine.
    if (address.host !== "") throw new Error("The file is not on this machine");
    const file = await open(fileURLToPath(address));
    try {
        const stats = await file.stat();
        // A device or pipe may never end.
        if (!stats.isFile()) throw new Error("The address is not a file");
        if (stats.size > maxSize) {
            throw new RangeError(`The file has more than ${maxSize} bytes`);
        }
        return {
            ...parseMediaType(undefined, address),
            address,
            body: await file.readFile(),
        };
    } finally {
        await file.close();
    }
}
