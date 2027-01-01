import { STATUS_CODES } from "node:http";
import { unescape } from "node:querystring";

import {
    type Dispatcher,
    getGlobalDispatcher,
    interceptors,
    request,
} from "undici";

import { parseMediaType } from "../encode/media-type.js";
import { shareCredentials } from "./address.js";
import { type BodyOptions, drop, readBody } from "./body.js";
import type { Resource } from "./resource.js";

/** The number of redirects browsers follow. */
const MAX_REDIRECTS = 20;

/**
 * How to send a request.
 */
export interface HttpOptions extends BodyOptions {
    /** The `Accept` header. */
    accept: string;
    /** Rejects if a redirect must not be followed. */
    check: (address: URL) => Promise<void>;
    dispatcher: Dispatcher | undefined;
}

/**
 * Write the credentials of an address as a header.
 *
 * @param address - The address.
 * @returns The header, or nothing if there are no credentials.
 */
function authorize({ password, username }: URL): Record<string, string> {
    if (username === "" && password === "") return {};
    // Unlike `decodeURIComponent`, this doesn't throw for a lone `%`.
    const credentials = `${unescape(username)}:${unescape(password)}`;
    return {
        authorization: `Basic ${Buffer.from(credentials).toString("base64")}`,
    };
}

/**
 * Send one request.
 *
 * @param address - The address.
 * @param options - How to send the request.
 * @returns The response.
 */
function send(
    address: URL,
    { accept, dispatcher = getGlobalDispatcher(), signal }: HttpOptions,
): Promise<Dispatcher.ResponseData> {
    return request(address, {
        dispatcher: dispatcher.compose(
            // Keeps the size that a compressed response declares.
            interceptors.decompress({ preserveHeaders: true }),
        ),
        headers: {
            accept,
            "accept-encoding": "gzip, deflate, br, zstd",
            // Some servers refuse requests without a name.
            "user-agent": "inline (+https://github.com/fb55/inline)",
            ...authorize(address),
        },
        signal,
    });
}

/**
 * Read where a response redirects to. Such a response is dropped.
 *
 * @param address - The address of the response.
 * @param response - The response.
 * @returns The next address, or `undefined` if this is the last one.
 */
function readRedirect(
    address: URL,
    response: Dispatcher.ResponseData,
): URL | undefined {
    const { headers, statusCode } = response;
    const { location } = headers;
    if (
        ![301, 302, 303, 307, 308].includes(statusCode) ||
        typeof location !== "string"
    ) {
        return undefined;
    }
    drop(response.body);
    const next = new URL(location, address);
    if (!["http:", "https:"].includes(next.protocol)) {
        throw new Error(`The server redirects to a ${next.protocol} address`);
    }
    shareCredentials(next, address);
    return next;
}

/**
 * Load a resource over HTTP(S). Follows redirects, and keeps credentials with
 * the server they are for.
 *
 * @param address - The address.
 * @param options - How to send the requests.
 * @returns The resource. Any status but 2xx is an error.
 */
export async function loadHttp(
    address: URL,
    options: HttpOptions,
): Promise<Resource> {
    let current = address;
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
        /* oxlint-disable no-await-in-loop -- Each address comes from the last response. */
        const response = await send(current, options);
        const { headers, statusCode } = response;
        const next = readRedirect(current, response);
        if (next) {
            await options.check(next);
            current = next;
        } else if (statusCode < 200 || statusCode >= 300) {
            drop(response.body);
            throw new Error(
                `The server answered ${statusCode} (${STATUS_CODES[statusCode] ?? "unknown"})`,
            );
        } else {
            const type = headers["content-type"];
            return {
                ...parseMediaType(
                    // Browsers go by the last of several.
                    (Array.isArray(type) ? type.at(-1) : type) ?? "",
                    current,
                ),
                address: current,
                body: await readBody(
                    response.body,
                    options,
                    // `NaN` without the header, which is never too large.
                    Number(headers["content-length"]),
                ),
            };
        }
        /* oxlint-enable no-await-in-loop */
    }
    throw new Error(`The server redirects more than ${MAX_REDIRECTS} times`);
}
