import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { parseMediaType } from "../encode/media-type.js";
import { type BodyOptions, readBody } from "./body.js";
import type { Resource } from "./resource.js";

/**
 * Load a file.
 *
 * @param address - The `file:` address.
 * @param options - How to read it.
 * @returns The file.
 */
export async function loadFile(
    address: URL,
    options: BodyOptions,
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
        if (stats.size > options.maxSize) {
            throw new RangeError(
                `The file has more than ${options.maxSize} bytes`,
            );
        }
        return {
            ...parseMediaType(undefined, address),
            address,
            // The file can grow in the meantime.
            body: await readBody(file.createReadStream(), options),
        };
    } finally {
        await file.close();
    }
}
