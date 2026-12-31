/**
 * Read a body, up to a limit. A small compressed response can expand to
 * gigabytes.
 *
 * @param body - The body.
 * @param maxSize - The most bytes it may have.
 * @param count - Called with the size of each part. May throw too.
 * @returns The bytes.
 */
export async function readBody(
    body: AsyncIterable<Uint8Array>,
    maxSize: number,
    count?: (size: number) => void,
): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of body) {
        count?.(chunk.length);
        size += chunk.length;
        if (size > maxSize) {
            throw new RangeError(`The file has more than ${maxSize} bytes`);
        }
        chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
}
