import {
    DecodeStream,
    type SnifferOptions,
    decodeBuffer,
    getEncoding,
} from "encoding-sniffer";

/** The bytes in which HTML may declare its encoding. */
const SNIFFED_BYTES = 1024;

/**
 * Say how to find the encoding of a script or stylesheet: a byte order mark
 * wins over the charset.
 *
 * @param charset - The charset the server or the file names, if any.
 * @param fallback - The encoding to use otherwise.
 * @returns The options.
 */
function sniffText(
    charset: string | undefined,
    fallback: string,
): SnifferOptions {
    return {
        defaultEncoding: "utf-8",
        // Enough for a byte order mark; what follows is not HTML.
        maxBytes: 3,
        transportLayerEncodingLabel: fallback,
        ...(charset !== undefined && { userEncoding: charset }),
    };
}

/**
 * Find the encoding of a script or stylesheet.
 *
 * @param body - The bytes.
 * @param charset - The charset the server or the file names, if any.
 * @param fallback - The encoding to use otherwise.
 * @returns The encoding.
 */
export function findEncoding(
    body: Uint8Array,
    charset: string | undefined,
    fallback: string,
): string {
    return getEncoding(body, sniffText(charset, fallback));
}

/**
 * Decode a script or stylesheet.
 *
 * @param body - The bytes.
 * @param charset - The charset the server or the file names, if any.
 * @param fallback - The encoding to use otherwise.
 * @returns The text.
 */
export function decodeText(
    body: Uint8Array,
    charset: string | undefined,
    fallback: string,
): string {
    return decodeBuffer(
        Buffer.from(body.buffer, body.byteOffset, body.length),
        sniffText(charset, fallback),
    );
}

/**
 * Take what a decoder has ready. It decodes while it is written to.
 *
 * @param stream - The decoder.
 * @returns The text.
 */
function readNow(stream: DecodeStream | undefined): string {
    const text: unknown = stream?.read();
    return typeof text === "string" ? text : "";
}

/**
 * Decode a chunk.
 *
 * @param stream - The decoder.
 * @param chunk - The bytes, or a string, which stays as it is.
 * @returns The text.
 */
function decodeNow(stream: DecodeStream, chunk: Uint8Array | string): string {
    if (typeof chunk === "string") return chunk;
    stream.write(chunk);
    return readNow(stream);
}

/**
 * Decodes a page as it arrives.
 */
export class PageDecoder {
    /** The encoding of the page, once there are enough bytes to tell. */
    encoding: string | undefined;
    readonly #charset: string | undefined;
    /** The start of the page, to find its encoding. */
    #head: Uint8Array = new Uint8Array();
    /** The chunks that wait for the encoding. */
    readonly #waiting: (Uint8Array | string)[] = [];
    #stream: DecodeStream | undefined;

    /**
     * @param charset - The charset the server names, if any.
     */
    constructor(charset?: string) {
        this.#charset = charset;
    }

    /**
     * Decode a chunk. A string is text already, but keeps its place.
     *
     * @param chunk - The bytes, or a string.
     * @returns The text that is complete. Its last characters may follow.
     */
    write(chunk: Uint8Array | string): string {
        if (this.#stream) return decodeNow(this.#stream, chunk);
        if (this.#head.length < SNIFFED_BYTES) {
            const start = Buffer.from(chunk.slice(0, SNIFFED_BYTES));
            this.#head = Buffer.concat([this.#head, start]);
        }
        // Before the first bytes, there is nothing to wait for.
        if (typeof chunk === "string" && this.#waiting.length === 0) {
            return chunk;
        }
        // A copy, as the caller may use its buffer again.
        this.#waiting.push(
            typeof chunk === "string" ? chunk : Buffer.from(chunk),
        );
        return this.#head.length < SNIFFED_BYTES ? "" : this.#start();
    }

    /**
     * Decode what is left. Without any bytes, the encoding stays open.
     *
     * @returns The last text.
     */
    end(): string {
        const text = this.#waiting.length === 0 ? "" : this.#start();
        this.#stream?.end();
        return text + readNow(this.#stream);
    }

    #start(): string {
        const options =
            this.#charset === undefined
                ? {}
                : { transportLayerEncodingLabel: this.#charset };
        this.encoding = getEncoding(this.#head, options);
        this.#head = new Uint8Array();
        const stream = new DecodeStream({
            // The encoding is known, so nothing has to wait.
            maxBytes: 1,
            transportLayerEncodingLabel: this.encoding,
        });
        this.#stream = stream;
        return this.#waiting
            .splice(0)
            .map((chunk) => decodeNow(stream, chunk))
            .join("");
    }
}
