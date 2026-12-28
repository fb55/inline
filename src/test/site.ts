import {
    type IncomingMessage,
    type ServerResponse,
    createServer,
} from "node:http";

import { onTestFinished } from "vitest";

/** A file with its `Content-Type`, or a function that answers itself. */
export type SiteFile =
    | [type: string, body: Uint8Array | string]
    | ((request: IncomingMessage, response: ServerResponse) => void);

/**
 * A web site on this machine, for one test.
 */
export interface Site {
    /** The address, with a slash at the end. */
    base: string;
    /** The paths of all requests, in order. */
    requests: string[];
}

/**
 * Serve files over HTTP until the test ends.
 *
 * @param files - The files, by path without the first slash.
 * @returns The site.
 */
export async function serve(files: Record<string, SiteFile>): Promise<Site> {
    const requests: string[] = [];
    const server = createServer((request, response) => {
        const path = (request.url ?? "").slice(1);
        requests.push(path);
        const file = Object.hasOwn(files, path) ? files[path] : undefined;
        if (typeof file === "function") {
            file(request, response);
        } else if (file) {
            response.writeHead(200, file[0] ? { "content-type": file[0] } : {});
            response.end(file[1]);
        } else {
            response.writeHead(404);
            response.end();
        }
    });
    // oxlint-disable-next-line promise/avoid-new -- A server only takes callbacks.
    await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", resolve);
    });
    onTestFinished(() => {
        server.close();
        server.closeAllConnections();
    });
    const address = server.address();
    if (address === null || typeof address === "string") {
        throw new Error("The server has no port");
    }
    return { base: `http://127.0.0.1:${address.port}/`, requests };
}
