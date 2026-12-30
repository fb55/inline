import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { type Server, createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

// oxlint-disable-next-line import/no-namespace -- A test checks all exports.
import * as inlineModule from "./index.js";

const { default: Inline } = inlineModule;

const files: Partial<Record<string, [type: string, body: string]>> = {
    "/google-analytics.com/ga.js": ["text/javascript", "track();"],
    "/image.png": ["image/png", "PNG"],
    "/page.js": ["text/html", "<p>not a script</p>"],
    "/script.js": ["text/javascript", "alert(1);</script>"],
    "/style.css": ["text/css", "body { color: red; }"],
};

let server: Server;
let base: string;
let dir: string;

/**
 * Strip the document around the body's contents.
 *
 * @param result - The output of `Inline`.
 * @returns The body's contents.
 */
function unwrap(result: string | undefined): string | undefined {
    const match =
        /^<html><head><\/head><body>(?<body>.*)<\/body><\/html>$/su.exec(
            result ?? "",
        );
    return match?.groups?.["body"] ?? result;
}

/**
 * Feed a page to `Inline` and wait for its callback.
 *
 * @param url - The address of the page.
 * @param html - The page, written in one chunk.
 * @param options - Options passed to `Inline`, if any.
 * @returns The callback's arguments.
 */
function run(
    url: string,
    html: string,
    options?: inlineModule.InlineOptions,
): Promise<{ error: Error | null; result: string | undefined }> {
    return new Promise((resolve) => {
        function callback(error: Error | null, result?: string): void {
            resolve({ error, result: unwrap(result) });
        }
        const inline =
            options === undefined
                ? new Inline(url, callback)
                : new Inline(url, options, callback);
        inline.write(`<html><head></head><body>${html}</body></html>`);
        inline.end();
    });
}

/**
 * Load a resource with `Inline#load` and wait for its callback.
 *
 * @param path - The resource, relative to the server.
 * @returns The callback's arguments.
 */
function load(path: string): Promise<Parameters<inlineModule.LoadCallback>> {
    return new Promise((resolve) => {
        new Inline(base, () => undefined).load(path, (...args) =>
            resolve(args),
        );
    });
}

/**
 * Load a resource with `Inline#getDataURI` and wait for its callback.
 *
 * @param path - The resource, relative to the server.
 * @returns The callback's arguments.
 */
function getDataURI(
    path: string,
): Promise<Parameters<inlineModule.DataURICallback>> {
    return new Promise((resolve) => {
        new Inline(base, () => undefined).getDataURI(path, (...args) =>
            resolve(args),
        );
    });
}

// oxlint-disable-next-line max-lines-per-function, max-statements -- The tests of one class.
describe("inline", () => {
    beforeAll(async () => {
        // oxlint-disable-next-line max-statements -- One case per file that the server has.
        server = createServer((request, response) => {
            const file = files[request.url ?? ""];
            if (request.url === "/moved.png") {
                response.writeHead(302, { location: "/image.png" });
                response.end();
            } else if (request.url === "/cookies") {
                response.writeHead(200, { "set-cookie": ["a=1", "b=2"] });
                response.end("ok");
            } else if (request.url === "/untyped.png") {
                response.end("PNG");
            } else if (file === undefined) {
                response.writeHead(404, { "content-type": "text/plain" });
                response.end("missing");
            } else {
                response.writeHead(200, { "content-type": file[0] });
                response.end(file[1]);
            }
        });
        await new Promise<void>((resolve) => {
            server.listen(0, "127.0.0.1", resolve);
        });
        const address = server.address();
        if (address === null || typeof address === "string") {
            throw new Error("The server has no port");
        }
        base = `http://127.0.0.1:${address.port}/`;

        dir = mkdtempSync(join(tmpdir(), "inline-"));
        writeFileSync(join(dir, "script.js"), "local();");
        writeFileSync(join(dir, "style.css"), "p { margin: 0; }");
        writeFileSync(join(dir, "image.png"), "PNG");
    });

    afterAll(() => {
        server.close();
        rmSync(dir, { force: true, recursive: true });
    });

    it("inlines scripts, stylesheets and images over HTTP", async () => {
        expect.hasAssertions();

        const { error, result } = await run(
            base,
            '<script src="script.js"></script><link rel="stylesheet" href="style.css"><img src="image.png">',
        );

        expect(error).toBeNull();
        expect(result).toBe(
            String.raw`<script>alert(1);&lt;\/script&gt;</script><style>body { color: red; }</style><img src="data:image/png;base64,UE5H">`,
        );
    });

    it("follows redirects for images", async () => {
        expect.hasAssertions();

        const { result } = await run(base, '<img src="moved.png">');

        expect(result).toBe('<img src="data:image/png;base64,UE5H">');
    });

    it("leaves elements alone when a resource cannot be loaded", async () => {
        expect.hasAssertions();

        const { error, result } = await run(
            base,
            '<script src="missing.js"></script><link rel="stylesheet" href="missing.css"><img src="missing.png">',
        );

        expect(error).toBeNull();
        expect(result).toBe(
            '<script src="missing.js"></script><link rel="stylesheet" href="missing.css"><img src="missing.png">',
        );
    });

    it("keeps images without a content type", async () => {
        expect.hasAssertions();

        const { result } = await run(base, '<img src="untyped.png">');

        expect(result).toBe('<img src="untyped.png">');
    });

    it("does not inline scripts served as HTML", async () => {
        expect.hasAssertions();

        const { result } = await run(base, '<script src="page.js"></script>');

        expect(result).toBe('<script src="page.js"></script>');
    });

    it("skips data URIs and Google Analytics", async () => {
        expect.hasAssertions();

        const html =
            '<img src="data:image/png;base64,UE5H"><script src="google-analytics.com/ga.js"></script>';
        const { result } = await run(base, html);

        expect(result).toBe(html);
    });

    it("loads relative paths from the file system", async () => {
        expect.hasAssertions();

        const { result } = await run(
            join(dir, "index.html"),
            '<script src="script.js"></script><link rel="stylesheet" href="style.css"><img src="image.png">',
        );

        // Files have no content type, so images stay as they are.
        expect(result).toBe(
            '<script>local();</script><style>p { margin: 0; }</style><img src="image.png">',
        );
    });

    it("inlines only the first use of a resource loaded twice at once", async () => {
        expect.hasAssertions();

        // The output is written before the second use's callback runs.
        const { result } = await run(
            base,
            '<img src="image.png"><img src="image.png">',
        );

        expect(result).toBe(
            '<img src="data:image/png;base64,UE5H"><img src="image.png">',
        );
    });

    it("can turn each kind of resource off", async () => {
        expect.hasAssertions();

        const html =
            '<script src="script.js"></script><link rel="stylesheet" href="style.css"><img src="image.png">';
        const { result } = await run(base, html, {
            images: false,
            scripts: false,
            stylesheets: false,
        });

        expect(result).toBe(html);
    });

    it("passes the status and final address of a response to load callbacks", async () => {
        expect.hasAssertions();

        const [error, response, body] = await load("moved.png");

        expect(error).toBeNull();
        expect(response?.statusCode).toBe(200);
        expect(response?.location).toBe(`${base}image.png`);
        expect(response?.headers["content-type"]).toBe("image/png");
        expect(body?.toString()).toBe("PNG");
    });

    it("passes every Set-Cookie header to load callbacks", async () => {
        expect.hasAssertions();

        const [, response] = await load("cookies");

        expect(response?.headers["set-cookie"]).toStrictEqual(["a=1", "b=2"]);
    });

    it("calls load callbacks with three arguments on errors", async () => {
        expect.hasAssertions();

        const args = await load("missing.png");

        expect(args).toHaveLength(3);
        expect(args).toStrictEqual([
            new Error('Received status code 404 ("Not Found")'),
            undefined,
            undefined,
        ]);
    });

    it("calls getDataURI callbacks with only the error on errors", async () => {
        expect.hasAssertions();

        const missing = await getDataURI("missing.png");

        expect(missing).toStrictEqual([
            new Error('Received status code 404 ("Not Found")'),
        ]);

        const untyped = await getDataURI("untyped.png");

        expect(untyped).toStrictEqual([
            new Error("no content-type was specified"),
        ]);
    });

    it("is what `require()` returns", () => {
        // oxlint-disable-next-line import/namespace -- Oxlint does not know this kind of export name.
        expect(inlineModule["module.exports"]).toBe(Inline);
    });

    it("works as a writable stream", () => {
        expect(new Inline(base, () => undefined).writable).toBe(true);
    });
});
