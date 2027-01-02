import type { Readable } from "node:stream";

/**
 * How to read a body.
 */
export interface BodyOptions {
    /** Called with the size of each part. */
    count?: ((size: number) => void) | undefined;
    /** The most bytes it may have. */
    maxSize: number;
    /** Stops reading. */
    signal: AbortSignal;
}

/**
 * Drop a body that nothing reads.
 *
 * @param body - The body.
 */
export function drop(body: Readable): void {
    // Without a listener, the error of a body cut off here would be uncaught.
    body.on("error", () => undefined).destroy();
}

/**
 * Read a body, up to a limit. A small compressed response can expand to
 * gigabytes.
 *
 * @param body - The body.
 * @param options - How to read it.
 * @param declaredSize - How many bytes it should have, if that is known.
 * @returns The bytes.
 */
export async function readBody(
    body: Readable,
    { count, maxSize, signal }: BodyOptions,
    declaredSize = 0,
): Promise<Uint8Array> {
    const tooLarge = `The file has more than ${maxSize} bytes`;
    if (declaredSize > maxSize) {
        drop(body);
        throw new RangeError(tooLarge);
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
        // A file does not listen to the signal.
        signal.throwIfAborted();
        count?.(chunk.length);
        size += chunk.length;
        if (size > maxSize) throw new RangeError(tooLarge);
        chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
}
