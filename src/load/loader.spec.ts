import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";

import { describe, expect, it, onTestFinished } from "vitest";

import { inline } from "../index.js";
import { run } from "../test/run.js";
import { type SiteFile, serve } from "../test/site.js";
import { Loader } from "./loader.js";

describe("loading", () => {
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
});
