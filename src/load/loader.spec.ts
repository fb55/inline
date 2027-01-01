import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout } from "node:timers/promises";
import { gzipSync } from "node:zlib";

import { describe, expect, it, onTestFinished } from "vitest";

import { type PageOptions, type ResourceUse, inline } from "../index.js";
import { files, run } from "../test/run.js";
import { type SiteFile, serve } from "../test/site.js";
import { Loader } from "./loader.js";

describe("loading", () => {
    it("asks about every address, also after a redirect", async () => {
        expect.hasAssertions();

        const site = await serve({
            ...files,
            "moved.js": (_request, response) => {
                response.writeHead(302, { location: "secret.js" }).end();
            },
            page: [
                "text/html",
                "<script src=moved.js></script><img src=image.png>",
            ],
        });
        // The caller's functions can be methods.
        class Policy implements PageOptions {
            readonly asked: string[] = [];
            allow({ pathname }: URL, { kind }: ResourceUse): Promise<boolean> {
                this.asked.push(`${kind} ${pathname}`);
                return Promise.resolve(pathname !== "/secret.js");
            }
        }
        const policy = new Policy();
        const { failures, html } = await inline(`${site.base}page`, policy);

        expect(policy.asked.toSorted()).toStrictEqual([
            "image /image.png",
            "page /page",
            "script /moved.js",
            "script /secret.js",
        ]);
        expect(site.requests.toSorted()).toStrictEqual([
            "image.png",
            "moved.js",
            "page",
        ]);
        expect(html).toContain(`<script src="${site.base}moved.js">`);
        expect(failures.map(({ error }) => error.message)).toStrictEqual([
            "The address is not allowed",
        ]);
    });

    it("keeps credentials with their server", async () => {
        expect.hasAssertions();

        const seen: (string | undefined)[] = [];
        /**
         * Note the credentials of a request.
         *
         * @param location - Where to go next, if anywhere.
         * @returns The file.
         */
        function note(location?: string): SiteFile {
            return (request, response) => {
                seen.push(request.headers.authorization);
                if (location !== undefined) {
                    response.writeHead(302, { location });
                }
                response.end();
            };
        }
        const other = await serve({ "b.png": note() });
        const site = await serve({
            "a.png": note("same.png"),
            "same.png": note(`${other.base}b.png`),
        });
        const address = site.base.replace("//", "//u:p@");
        await inline(address, { html: "<img src=a.png>" });
        await inline(address, { html: `<img src="${site.base}same.png">` });

        expect(seen).toStrictEqual([
            "Basic dTpw",
            "Basic dTpw",
            undefined,
            "Basic dTpw",
            undefined,
        ]);
    });

    it("tells no one the credentials of the page", async () => {
        expect.hasAssertions();

        const { base } = await serve({
            moved: (_request, response) => {
                response.writeHead(302, { location: "page#b" }).end();
            },
            page: ["text/html", ""],
        });
        const address = new URL(`${base.replace("//", "//u:p@")}moved#a`);
        const page = await new Loader(address, {}).loadPage(address);
        const { failures } = await inline(address, { html: "<img src=a.png>" });

        expect(page.address.href).toBe(`${base}page`);
        expect(failures[0]?.address).toBe(`${base}a.png`);
    });

    it("ends stylesheets that import each other, also if none fits", async () => {
        expect.hasAssertions();

        const address = new URL("https://a.test/a.css");
        const loader = new Loader(address, { load: () => new Response("a") });
        const loading = loader.load(address, "style");
        await loading.ready;
        let uses = 0;
        while (uses < 200_000 && loading.take(0)) uses++;

        expect(uses).toBe(100_000);
        // The text of the last one still fits.
        expect(loading.take(1)).toBeDefined();
    });

    it("finds a resource that is there before an earlier one", async () => {
        expect.hasAssertions();

        const loader = new Loader(new URL("https://a.test/"), {
            load: ({ pathname }) =>
                pathname === "/slow"
                    ? Promise.withResolvers<Response>().promise
                    : new Response("a"),
        });
        loader.load(new URL("https://a.test/slow"), "image");
        loader.load(new URL("https://a.test/fast"), "image");

        await expect(
            Promise.race([loader.hasResources(), setTimeout(100, "late")]),
        ).resolves.toBe(true);

        loader.close();
    });

    it("gives up on endless redirects and redirects to other schemes", async () => {
        expect.hasAssertions();

        const { failures } = await run("<img src=loop><img src=file>", {
            file: (_request, response) => {
                response
                    .writeHead(302, { location: "file:///etc/hosts" })
                    .end();
            },
            loop: (_request, response) => {
                response.writeHead(302, { location: "loop" }).end();
            },
        });

        expect(failures).toStrictEqual([
            "image loop: The server redirects more than 20 times",
            "image file: The server redirects to a file: address",
        ]);
    });

    it("rejects with a TimeoutError, before and within a response", async () => {
        expect.hasAssertions();

        const { base } = await serve({
            moved: (_request, response) => {
                response.writeHead(302, { location: "silent" }).end();
            },
            silent: () => undefined,
            stuck: (_request, response) => {
                response.writeHead(200, { "content-encoding": "gzip" });
                response.write(gzipSync("<p>").subarray(0, 12));
            },
        });
        const results = await Promise.allSettled(
            ["moved", "silent", "stuck"].map((page) =>
                inline(base + page, { timeout: 100 }),
            ),
        );

        expect(results).toMatchObject(
            Array.from({ length: 3 }, () => ({
                reason: { name: "TimeoutError" },
                status: "rejected",
            })),
        );
    });

    it("reads only regular files of this machine", async () => {
        expect.hasAssertions();

        const directory = mkdtempSync(`${tmpdir()}/inline-`);
        onTestFinished(() => {
            rmSync(directory, { recursive: true });
        });
        execFileSync("mkfifo", [`${directory}/pipe`]);
        const { failures } = await inline("file:///page.html", {
            html: `<img src=/dev/zero><img src=${directory}/pipe><img src=//example.com/a.png>`,
        });

        expect(failures.map(({ error }) => error.message)).toStrictEqual([
            "The address is not a file",
            "The address is not a file",
            "The file is not on this machine",
        ]);
    });

    it("lets the caller answer", async () => {
        expect.hasAssertions();

        const html =
            "<link rel=stylesheet href=app:a.css><img src=image.png><img src=a.svg><img src=gone.png><img src=ftp://a/>";
        const result = await run(
            html,
            {},
            {
                load(address) {
                    if (address.protocol === "app:") {
                        return new Response("a{}", {
                            headers: { "content-type": "text/css" },
                        });
                    }
                    if (address.pathname === "/a.svg") {
                        return new Response(Buffer.from("<svg/>"));
                    }
                    return address.pathname === "/gone.png"
                        ? new Response("", { status: 410 })
                        : undefined;
                },
            },
        );

        expect(result).toStrictEqual({
            failures: [
                "image gone.png: The loader answered 410",
                "image ftp://a/: inline cannot load ftp: addresses",
            ],
            html: '<style>a{}</style><img src="data:image/png,PNG"><img src="data:image/svg+xml,<svg/>"><img src=gone.png><img src=ftp://a/>',
            removedPolicies: [],
            requests: ["image.png"],
        });
    });

    it("lets a page use files if the caller says so", async () => {
        expect.hasAssertions();

        const html = `<script src="${import.meta.url}"></script>`;
        const allowed = await run(html, {}, { files: true });
        const refused = await inline(import.meta.url, { files: false, html });

        expect(allowed.failures).toStrictEqual([]);
        expect(refused.failures).toHaveLength(1);
    });

    it("keeps a page of the web from files, whatever the caller asked for", async () => {
        expect.hasAssertions();

        const { base } = await serve({
            page: ["text/html", "<img src=file:///a.png>"],
        });
        const { failures } = await inline("file:///page.html", {
            load: (_address, { kind }) =>
                kind === "page" ? fetch(`${base}page`) : new Response("A"),
        });

        expect(failures.map(({ error }) => error.message)).toStrictEqual([
            "The page may not use files",
        ]);
    });

    it("does not repeat a type of any length", async () => {
        expect.hasAssertions();

        const type = `image/png;charset=${"x".repeat(999)}`;
        const { html } = await run("<img src=image>", { image: [type, "A"] });

        expect(html).toMatch(
            /^<img src="data:image\/png;charset=x{1,200},A">$/u,
        );
    });

    it("keeps to the size limits", async () => {
        expect.hasAssertions();

        const result = await run(
            "<img src=4><img src=8><img src=20><img src=4><img src=4><img src=4><img src=2>",
            {
                2: ["", "22"],
                20: (_request, response) => {
                    // Refused by its size alone: nothing follows.
                    response.writeHead(200, {
                        "content-encoding": "gzip",
                        "content-length": 20,
                    });
                    response.flushHeaders();
                },
                4: ["", "4444"],
                8: (_request, response) => {
                    response.writeHead(200, { "content-encoding": "gzip" });
                    response.end(gzipSync("88888888"));
                },
            },
            { maxSize: 6, maxTotalSize: 14, timeout: 1000 },
        );

        expect(result.html).toBe(
            '<img src="data:application/octet-stream,4444"><img src=8><img src=20><img src="data:application/octet-stream,4444"><img src="data:application/octet-stream,4444"><img src=4><img src="data:application/octet-stream,22">',
        );
        expect(result.failures).toStrictEqual([
            "image 8: The file has more than 6 bytes",
            "image 20: The file has more than 6 bytes",
            "image 4: The result would be too large",
        ]);
    });

    it("checks no more than it may use", async () => {
        expect.hasAssertions();

        const refused = "<script src=a.js integrity=sha256-A></script>";
        const html = `${refused}${refused}<script src=a.js></script>`;
        const result = await run(
            html,
            { "a.js": ["", "1234"] },
            { maxTotalSize: 8 },
        );

        expect(result.html).toBe(html);

        // For an image, that is only its type.
        const images = await run(
            "<img src=page><img src=page><img src=image.png>",
            { page: ["text/html", "1234"] },
            { maxTotalSize: 8 },
        );

        expect(images.html).toContain('"data:image/png,PNG"');
    });

    it("drops an answer that says it is too large", async () => {
        expect.hasAssertions();

        const { promise: next, resolve } = Promise.withResolvers<Response>();
        const body = new ReadableStream({
            // Without this, the second image never loads.
            cancel() {
                resolve(new Response("b"));
            },
        });
        const large = new Response(body, {
            headers: { "content-length": "7" },
        });
        const { failures } = await run(
            "<img src=a><img src=b>",
            {},
            {
                load: ({ pathname }) => (pathname === "/a" ? large : next),
                maxSize: 5,
            },
        );

        expect(failures).toStrictEqual([
            "image a: The file has more than 5 bytes",
        ]);
    });

    it("rejects in strict mode", async () => {
        expect.hasAssertions();

        await expect(
            run("<img src=missing.png>", {}, { strict: true }),
        ).rejects.toThrow(
            /^Cannot inline http:.*missing\.png: The server answered 404/u,
        );
    });

    it("loads a page that is a file and may not use files", async () => {
        expect.hasAssertions();

        const { failures } = await inline("file:///page.html", {
            files: false,
            load: () => new Response(Buffer.from("<img src=a.png>")),
        });

        expect(failures.map(({ error }) => error.message)).toStrictEqual([
            "The page may not use files",
        ]);
    });

    it("stops once there is too much", async () => {
        expect.hasAssertions();

        let requests = 0;
        const { promise } = Promise.withResolvers<undefined>();
        const { failures } = await run(
            Array.from({ length: 20 }, (_, index) => `<img src=${index}>`).join(
                "",
            ),
            {},
            {
                load() {
                    requests++;
                    // The first one never answers.
                    return requests === 1 ? promise : new Response("four");
                },
                // Also counts what fails.
                maxSize: 3,
                maxTotalSize: 3,
            },
        );

        expect(failures).toHaveLength(20);
        expect(requests).toBe(8);
    });

    it("gives up on functions that never answer", async () => {
        expect.hasAssertions();

        const { promise } = Promise.withResolvers<undefined>();
        const reason = new Error("Enough");
        const { failures } = await run(
            "<img src=a.png>",
            {},
            { load: () => promise, timeout: 20 },
        );

        expect(failures).toStrictEqual([
            "image a.png: The operation was aborted due to timeout",
        ]);
        await expect(
            run(
                "<img src=a.png>",
                {},
                {
                    load: () => promise,
                    signal: AbortSignal.abort(reason),
                    strict: true,
                },
            ),
        ).rejects.toBe(reason);
    });

    it("stops what the caller's functions started", async () => {
        expect.hasAssertions();

        const stopped: string[] = [];
        const { failures } = await run(
            "<img src=slow><img src=gone><img src=late>",
            {},
            {
                allow: async ({ pathname }) => {
                    if (pathname === "/late") await setTimeout(60);
                    return true;
                },
                load({ pathname }) {
                    const body = new ReadableStream({
                        cancel() {
                            stopped.push(pathname);
                            // As if a copy of the response was still open.
                            return Promise.withResolvers<undefined>().promise;
                        },
                    });
                    const status = pathname === "/gone" ? 404 : 200;
                    return new Response(body, { status });
                },
                timeout: 30,
            },
        );
        await setTimeout(60);

        expect(failures).toStrictEqual([
            "image slow: The operation was aborted due to timeout",
            "image gone: The loader answered 404",
            "image late: The operation was aborted due to timeout",
        ]);
        expect(stopped).toStrictEqual(["/gone", "/slow"]);
    });

    it("tells the type of a response by its last address", async () => {
        expect.hasAssertions();

        const response = new Response(Buffer.from("PNG"));
        Object.defineProperty(response, "url", {
            value: "http://a.test/b.png",
        });
        const { html } = await run("<img src=a>", {}, { load: () => response });

        expect(html).toBe('<img src="data:image/png,PNG">');
    });

    it("refuses a limit that is not a number", async () => {
        expect.hasAssertions();

        await expect(run("", {}, { maxSize: Number.NaN })).rejects.toThrow(
            RangeError,
        );
    });
});
