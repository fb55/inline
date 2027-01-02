import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

import { describe, expect, it, onTestFinished } from "vitest";

import { InlineStream, inline } from "./index.js";
import { files, run } from "./test/run.js";
import { type SiteFile, serve } from "./test/site.js";

describe("inline", () => {
    it("loads a page and inlines what it uses", async () => {
        expect.hasAssertions();

        const site = await serve({
            ...files,
            "page/": [
                "text/html; charset=utf-8",
                `<!doctype html>
<html lang=en>
<head><link rel=stylesheet href=../style.css media='print' />
<script src="../script.js" id="s"></script></head>
<body><IMG alt='"' src=../image.png class=a><p>Rest`,
            ],
        });

        await expect(inline(`${site.base}page/`)).resolves.toStrictEqual({
            failures: [],
            html: `<!doctype html>
<html lang=en>
<head><meta charset="utf-8"><style media='print'>p { color: red; }</style>
<script id="s">alert(1);</script></head>
<body><IMG alt='"' src="data:image/png,PNG" class=a><p>Rest`,
            removedPolicies: [],
        });
    });

    it("copies everything else as it is", async () => {
        expect.hasAssertions();

        const html =
            "<!DOCTYPE HTML PUBLIC \"x\">\r\n<HTML><!-- <img src=image.png> --><P Class = 'a' class=b>&copy &amp;&#x26;<textarea><img src=image.png></textarea><svg viewBox='0 0 1 1'/></P ></b><form><form><a href=x>";

        await expect(run(html)).resolves.toStrictEqual({
            failures: [],
            html,
            removedPolicies: [],
            requests: [],
        });
    });

    it("requests a resource once and inlines every use", async () => {
        expect.hasAssertions();

        const result = await run(
            '<img src="image.png"><img src="/image.png#a"><img src="image.png">',
        );

        expect(result.requests).toStrictEqual(["image.png"]);
        expect(result.html).toBe('<img src="data:image/png,PNG">'.repeat(3));
    });

    it("leaves and reports what cannot be loaded", async () => {
        expect.hasAssertions();

        const html =
            "<script src=missing.js></script><link rel=stylesheet href=page.html><img src=missing.png><img src=missing.png>";
        const result = await run(html, { "page.html": ["text/html", "<p>"] });

        expect(result.html).toBe(html);
        expect(result.failures).toStrictEqual([
            "script missing.js: The server answered 404 (Not Found)",
            "style page.html: The type of the stylesheet is text/html",
            "image missing.png: The server answered 404 (Not Found)",
        ]);
    });

    it("inlines only the kinds it is told to", async () => {
        expect.hasAssertions();

        const result = await run(
            "<script src=script.js></script><img src=image.png>",
            {},
            { kinds: ["script"] },
        );

        expect(result.html).toBe(
            "<script>alert(1);</script><img src=image.png>",
        );
        expect(result.requests).toStrictEqual(["script.js"]);
    });

    it("keeps scripts on time and in one piece", async () => {
        expect.hasAssertions();

        const result = await run(
            "<script defer src=script.js></script><script async src=script.js></script><script onload=a() src=script.js></script><script src=script.js>{}</script><script src=end.js></script><script src=comment.js></script>",
            {
                "comment.js": ["text/javascript", "'<!--<script>'"],
                "end.js": ["text/javascript", "'</SCRIPT>'"],
            },
        );

        expect(result.html).toBe(
            '<script defer src="data:text/javascript,alert(1);"></script><script async src="data:text/javascript,alert(1);"></script><script onload=a() src="data:text/javascript,alert(1);"></script><script src="data:text/javascript,alert(1);">{}</script><script src="data:text/javascript,\'</SCRIPT>\'"></script><script src="data:text/javascript,\'<!--<script>\'"></script>',
        );
    });

    it("reads the files of a page that is a string as UTF-8", async () => {
        expect.hasAssertions();

        const { html } = await run("<script src=a.js></script>", {
            "a.js": ["text/javascript", "'\u00E9'"],
        });

        expect(html).toBe("<script>'\u00E9'</script>");
    });

    it("tells scripts where they are on a server with several paths", async () => {
        expect.hasAssertions();

        const { html } = await inline("https://a.test/b", {
            absoluteLinks: false,
            html: "<script src=https://a.test/c/d.js></script><script src=https://a.test//e.js></script><script src=' /f.js'></script>",
            load: () => new Response("currentScript"),
        });

        expect(html).toContain('URL("/c/d.js",');
        expect(html).toContain('URL("/.//e.js",');
        expect(html).toContain('URL("/f.js",');
    });

    it("tells scripts where they came from", async () => {
        expect.hasAssertions();

        const { html } = await run("<script src=a.js></script>", {
            "a.js": [
                "text/javascript",
                "/* A */ 'use strict'\nalert(document.currentScript.src)",
            ],
        });

        expect(html).toMatch(
            /^<script>"use strict";document\.currentScript&&this\.Object\.defineProperty\(document\.currentScript,"src",\{value:new this\.URL\("a\.js",this\.document\.baseURI\)\.href\}\);\/\* A \*\/ 'use strict'\nalert\(/u,
        );
    });

    it("leaves scripts that browsers skip", async () => {
        expect.hasAssertions();

        const html =
            "<script nomodule src=script.js></script><script type=text/template src=script.js></script>";
        const result = await run(html);

        expect(result.html).toBe(html);
        expect(result.requests).toStrictEqual([]);
    });

    it("keeps stylesheets a <style> cannot replace as links", async () => {
        expect.hasAssertions();

        const result = await run(
            '<link rel="alternate stylesheet" title=a href=style.css><link rel=stylesheet disabled href=style.css><link rel=stylesheet href=end.css><link rel=next href=x><link rel=stylesheet type=text/less href=x>',
            { "end.css": ["text/css", 'a::before { content: "</style>" }'] },
        );

        expect(result.html).toBe(
            '<link rel="alternate stylesheet" title=a href="data:text/css,p { color: red; }"><link rel=stylesheet disabled href="data:text/css,p { color: red; }"><link rel=stylesheet href="data:text/css,a::before { content: %22</style>%22 }"><link rel=next href=x><link rel=stylesheet type=text/less href=x>',
        );
    });

    it("checks integrity attributes", async () => {
        expect.hasAssertions();

        const hash = createHash("sha256").update(files["style.css"][1]);
        const right = `sha256-${hash.copy().digest("base64")}`;
        const unpadded = `sha256-${hash.digest("base64url")}`;
        const result = await run(
            `<link rel=stylesheet integrity="sha256-wrong ${right}" href=style.css crossorigin><link rel=stylesheet integrity=${unpadded} href=style.css><script src=script.js integrity=sha384-AAAA></script>`,
        );

        expect(result.failures).toStrictEqual([
            "script script.js: The resource does not match its integrity attribute",
        ]);
        expect(result.html).toBe(
            "<style>p { color: red; }</style><style>p { color: red; }</style><script src=script.js integrity=sha384-AAAA></script>",
        );
    });

    it("resolves addresses against the first <base> and the page's last address", async () => {
        expect.hasAssertions();

        const site = await serve({
            "a/b/x.png": ["image/png", "PNG"],
            "a/page": [
                "text/html",
                "<template><template></template><base href=d/></template><svg><template></svg><base href=b/><base href=c/><img src=x.png>",
            ],
            moved: (_request, response) => {
                response.writeHead(302, { location: "/a/page" }).end();
            },
        });
        const { failures } = await inline(`${site.base}moved`);

        expect(failures).toStrictEqual([]);
        expect(site.requests).toStrictEqual(["moved", "a/page", "a/b/x.png"]);
    });

    it("decodes each file by its own encoding", async () => {
        expect.hasAssertions();

        const latin1 = Buffer.from("'\u00E9'", "latin1");
        const result = await run(
            Buffer.from(
                "<head><script src=page.js></script><script src=header.js></script><script src=bom.js></script><link rel=stylesheet href=at.css><meta charset=windows-1252>\u00E9",
                "latin1",
            ),
            {
                "at.css": [
                    "text/css",
                    Buffer.from('@charset "windows-1251";\u00E9', "latin1"),
                ],
                "bom.js": ["text/javascript", "\uFEFF'\u00E9'"],
                "header.js": (_request, response) => {
                    const type = "text/javascript; charset=windows-1251";
                    response.setHeader("content-type", ["text/html", type]);
                    response.end(latin1);
                },
                "page.js": ["text/javascript", latin1],
            },
        );

        expect(result.html).toBe(
            "<head><meta charset=\"utf-8\"><script>'\u00E9'</script><script>'\u0439'</script><script>'\u00E9'</script><style>@charset \"windows-1251\";\u0439</style><meta charset=\"utf-8\">\u00E9",
        );
    });

    it("declares the encoding of a page that arrives as bytes", async () => {
        expect.hasAssertions();

        const long = `<!--${"-".repeat(1100)}-->`;
        const style = 'style="a:url(&quot;data:text/plain,c&quot;)"';
        const pages = {
            "": "",
            "<!doctype html>\n<html><p>a": `<!doctype html>\n<html><meta charset="utf-8"><p>a`,
            "<head style=a:url(b)><p>": `<head ${style}><meta charset="utf-8"><p>`,
            "<head><title>a</title><meta charset=UTF-8>":
                "<head><title>a</title><meta charset=UTF-8>",
            "<html style=a:url(b)><p>": `<html ${style}><meta charset="utf-8"><p>`,
            "<meta charset=utf8mb4>": '<meta charset="utf-8">',
            // The import map can come before this script.
            "<script type=module>1</script><meta charset=utf-8>":
                '<meta charset="utf-8"><script type=module>1</script><meta charset=utf-8>',
            [`<title>a</title>${long}<meta http-equiv=Content-Type content="text/html; CHARSET=latin1">`]: `<meta charset="utf-8"><title>a</title>${long}<meta http-equiv=Content-Type content="text/html; charset=utf-8">`,
            "a<b>c": '<meta charset="utf-8">a<b>c',
        };
        const results = await Promise.all(
            Object.keys(pages).map(async (html) => {
                const result = await inline("https://example.com/", {
                    html: Buffer.from(html),
                    load: () =>
                        new Response("c", {
                            headers: { "content-type": "text/plain" },
                        }),
                });
                return result.html;
            }),
        );

        expect(results).toStrictEqual(Object.values(pages));
    });

    it("reads compressed files and sends the credentials of an address", async () => {
        expect.hasAssertions();

        const site = await serve({
            "a.css": (request, response) => {
                response.writeHead(200, { "content-encoding": "gzip" });
                response.end(gzipSync(`${request.headers.authorization}`));
            },
        });
        const { html } = await inline(
            site.base.replace("//", "//user:p%40ss@"),
            { html: "<link rel=stylesheet href=a.css>" },
        );

        expect(html).toBe(
            `<style>Basic ${Buffer.from("user:p@ss").toString("base64")}</style>`,
        );
    });

    it("reads files", async () => {
        expect.hasAssertions();

        const directory = mkdtempSync(join(tmpdir(), "inline-"));
        onTestFinished(() => {
            rmSync(directory, { recursive: true });
        });
        writeFileSync(join(directory, "a.svg"), "<svg/>");
        writeFileSync(
            join(directory, "index.html"),
            '<meta charset="utf-8"><img src=a.svg>',
        );

        await expect(
            inline(pathToFileURL(join(directory, "index.html"))),
        ).resolves.toStrictEqual({
            failures: [],
            html: '<meta charset="utf-8"><img src="data:image/svg+xml,<svg/>">',
            removedPolicies: [],
        });
    });

    it("does not read files for a page from the web", async () => {
        expect.hasAssertions();

        const result = await run(`<script src="${import.meta.url}"></script>`);

        expect(result.html).toContain("<script src=");
        expect(result.failures).toHaveLength(1);
        expect(result.failures[0]).toContain("may not use files");
    });

    it("rejects if the page itself cannot be used", async () => {
        expect.hasAssertions();

        const { base } = await serve(files);

        await expect(inline(`${base}missing`)).rejects.toThrow("404");
        await expect(inline(`${base}image.png`)).rejects.toThrow(
            "is image/png, not HTML",
        );
    });

    it("loads a few resources at a time", async () => {
        expect.hasAssertions();

        let running = 0;
        let most = 0;
        const names = Array.from({ length: 20 }, (_, index) => `${index}.png`);
        const { failures } = await run(
            names.map((name) => `<img src=${name}>`).join(""),
            Object.fromEntries(
                names.map((name): [string, SiteFile] => [
                    name,
                    (_request, response): void => {
                        running++;
                        most = Math.max(most, running);
                        setTimeout(() => {
                            running--;
                            response.end("x");
                        }, 5);
                    },
                ]),
            ),
        );

        expect(failures).toStrictEqual([]);
        expect(most).toBe(8);
    });

    it("gives up on slow resources, and on everything when aborted", async () => {
        expect.hasAssertions();

        const slow = { "slow.png": (): undefined => undefined };
        const { failures } = await run("<img src=slow.png>", slow, {
            timeout: 20,
        });

        expect(failures).toStrictEqual([
            "image slow.png: The operation was aborted due to timeout",
        ]);

        await expect(
            run("<img src=slow.png>", slow, {
                signal: AbortSignal.timeout(20),
            }),
        ).rejects.toThrow("The operation was aborted due to timeout");
        await expect(
            run("", {}, { signal: AbortSignal.abort(new Error("Enough")) }),
        ).rejects.toThrow("Enough");
    });
});

describe("the stream", () => {
    it("gives the same result however the page arrives", async () => {
        expect.hasAssertions();

        const { base } = await serve({
            ...files,
            "missing.png": ["text/html", ""],
        });
        const html = Buffer.from(
            `<!doctype html><title>\u00E9\u{1F600}</title><link rel=stylesheet href=style.css><script src=script.js></script><p title="a > b">Text &amp; more<img src=missing.png><!-- c --><meta charset=utf-8>`,
        );
        const whole = await inline(base, { html });
        const results = await Promise.all(
            [1, 7, 1000].map(async (size) => {
                const stream = new InlineStream(base);
                const chunks = Array.from(
                    { length: Math.ceil(html.length / size) },
                    (_, index) =>
                        html.subarray(index * size, (index + 1) * size),
                );
                const result = await new Response(
                    ReadableStream.from(chunks).pipeThrough(stream),
                ).text();
                return { failures: stream.failures.length, result };
            }),
        );

        expect(whole.html).toContain("<style>p { color: red; }</style>");
        expect(results).toStrictEqual(
            results.map(() => ({ failures: 1, result: whole.html })),
        );
    });

    it("keeps characters whole that two strings share", async () => {
        expect.hasAssertions();

        const stream = new InlineStream("https://example.com/");
        const parts = ["<p>a\uD83D", "\uDE00b\uD83D"];
        const result = ReadableStream.from(parts).pipeThrough(stream);

        await expect(new Response(result).text()).resolves.toBe(
            '<meta charset="utf-8"><p>a\u{1F600}b\uFFFD',
        );
    });

    it("keeps bytes and strings in order", async () => {
        expect.hasAssertions();

        const stream = new InlineStream("https://example.com/");
        const parts = [
            Buffer.from("<meta charset=latin1><p>\u00E9", "latin1"),
            "\u{1F600}",
            Buffer.from("\u00E9</p>", "latin1"),
        ];
        const result = ReadableStream.from(parts).pipeThrough(stream);

        await expect(new Response(result).text()).resolves.toBe(
            '<meta charset="utf-8"><p>\u00E9\u{1F600}\u00E9</p>',
        );
    });

    it("finds the encoding after a string", async () => {
        expect.hasAssertions();

        const stream = new InlineStream("https://example.com/");
        const parts = [
            Buffer.from("<!doctype html>"),
            "<!-- added -->",
            Buffer.from("<meta charset=utf-8><p>\u00E9</p>"),
        ];
        const result = ReadableStream.from(parts).pipeThrough(stream);

        await expect(new Response(result).text()).resolves.toBe(
            "<!doctype html><!-- added --><meta charset=utf-8><p>\u00E9</p>",
        );
    });

    it("uses the encoding that a string before the bytes declares", async () => {
        expect.hasAssertions();

        const stream = new InlineStream("https://example.com/");
        const parts = ["<meta charset=utf-8>", Buffer.from("<p>\u00E9</p>")];
        const result = ReadableStream.from(parts).pipeThrough(stream);

        await expect(new Response(result).text()).resolves.toBe(
            "<meta charset=utf-8><p>\u00E9</p>",
        );
    });

    it("lets the caller use a buffer again", async () => {
        expect.hasAssertions();

        const stream = new InlineStream("https://example.com/");
        const writer = stream.writable.getWriter();
        const result = new Response(stream.readable).text();
        const buffer = Buffer.from("first");
        await writer.write(buffer);
        buffer.write("other");
        await writer.write(buffer);
        await writer.close();

        await expect(result).resolves.toBe('<meta charset="utf-8">firstother');
    });

    it("loads what follows while it waits", async () => {
        expect.hasAssertions();

        let finishFirst: (() => void) | undefined;
        const { base } = await serve({
            "first.png": (_request, response) => {
                finishFirst = (): void => {
                    response.end();
                };
            },
            "second.png": (_request, response) => {
                finishFirst?.();
                response.end();
            },
        });
        const stream = new InlineStream(base, { timeout: 1000 });
        const page = ["<img src=first.png>", "<img src=second.png>"];
        await new Response(
            ReadableStream.from(page).pipeThrough(stream),
        ).text();

        expect(stream.failures).toStrictEqual([]);
    });

    it("fails when it is aborted", async () => {
        expect.hasAssertions();

        const { base } = await serve({ "slow.png": () => undefined });
        const stream = new InlineStream(base, {
            signal: AbortSignal.timeout(20),
        });

        await expect(
            new Response(
                ReadableStream.from(["<img src=slow.png>"]).pipeThrough(stream),
            ).text(),
        ).rejects.toThrow("The operation was aborted due to timeout");
    });
});
