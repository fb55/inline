import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { parseMediaType } from "../encode/media-type.js";
import { readBody } from "./body.js";
import type { Resource } from "./resource.js";

/**
 * Load a file.
 *
 * @param address - The `file:` address.
 * @param maxSize - The most bytes it may have.
 * @param count - Called with the size of each part.
 * @returns The file.
 */
export async function loadFile(
    address: URL,
    maxSize: number,
    count?: (size: number) => void,
): Promise<Resource> {
    // On Windows, such an address would connect to another machine.
    if (address.host !== "") throw new Error("The file is not on this machine");
    const file = await open(
        fileURLToPath(address),
        // To read. Otherwise, a pipe opens only once something writes to it.
        constants.O_NONBLOCK,
    );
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
            // The file can grow in the meantime.
            body: await readBody(file.createReadStream(), maxSize, count),
        };
    } finally {
        await file.close();
    }
}
