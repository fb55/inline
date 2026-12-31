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
 * @param declaredSize - How many bytes it should have, if that is known.
 * @returns The bytes.
 */
export async function readBody(
    body: AsyncIterable<Uint8Array>,
    { count, maxSize, signal }: BodyOptions,
    declaredSize = 0,
): Promise<Uint8Array> {
    /**
     * Throw if a body is too large.
     *
     * @param bytes - How many bytes it has.
     */
    function checkSize(bytes: number): void {
        if (bytes > maxSize) {
            throw new RangeError(`The file has more than ${maxSize} bytes`);
        }
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of body) {
        // A file does not listen to the signal.
        signal.throwIfAborted();
        // Before it counts. In here, an error drops the rest of the body.
        checkSize(declaredSize);
        count?.(chunk.length);
        size += chunk.length;
        checkSize(size);
        chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
}
