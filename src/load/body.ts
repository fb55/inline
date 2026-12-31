/**
 * How to read a body.
 */
export interface BodyOptions {
    /** Called with the size of each part. May throw too. */
    count?: ((size: number) => void) | undefined;
    /** The most bytes it may have. */
    maxSize: number;
    /** Stops reading. */
    signal: AbortSignal;
}

/**
 * Read a body, up to a limit. A small compressed response can expand to
 * gigabytes.
 *
 * @param body - The body.
 * @param options - How to read it.
 * @returns The bytes.
 */
export async function readBody(
    body: AsyncIterable<Uint8Array>,
    { count, maxSize, signal }: BodyOptions,
): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of body) {
        // A file does not listen to the signal.
        signal.throwIfAborted();
        count?.(chunk.length);
        size += chunk.length;
        if (size > maxSize) {
            throw new RangeError(`The file has more than ${maxSize} bytes`);
        }
        chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
}
