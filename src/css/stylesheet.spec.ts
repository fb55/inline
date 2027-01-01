import { describe, expect, it } from "vitest";

import { inline } from "../index.js";
import { run } from "../test/run.js";
import type { SiteFile } from "../test/site.js";

const LINK = "<link rel=stylesheet href=css/main.css>";

/**
 * Inline a page with one stylesheet.
 *
 * @param css - The stylesheet, at `css/main.css`.
 * @param more - Other files.
 * @returns The new stylesheet, and how it was loaded.
 */
async function runCss(
    css: string,
    more: Record<string, SiteFile> = {},
): Promise<{ css: string; failures: string[]; requests: string[] }> {
    const { failures, html, requests } = await run(LINK, {
        "css/main.css": ["text/css", css],
        ...more,
    });
    return {
        css: html.replace("<style>", "").replace("</style>", ""),
        failures,
        requests: requests.slice(1),
    };
}

/**
 * Read the stylesheet an `@import` names.
 *
 * @param css - The stylesheet with the `@import`.
 * @returns The stylesheet inside.
 */
async function readImport(css: string): Promise<string> {
    const address = /@import (?:url\()?"(?<address>[^"]*)"/u.exec(css)
        ?.groups?.["address"];
    const response = await fetch(address ?? "");
    return response.text();
}

describe("resources of stylesheets", () => {
    it("resolves addresses against the stylesheet", async () => {
        expect.hasAssertions();

        const result = await runCss(
            "a{b:url(../image.png);c:url('a.svg#x');d:url(missing.png);e:url(#id);f:url(data:,a)}",
            { "css/a.svg": ["image/svg+xml", `<svg id="a"/>`] },
        );

        expect(result.requests).toStrictEqual([
            "image.png",
            "css/a.svg",
            "css/missing.png",
        ]);
        expect(result.css).toMatch(
            /^a\{b:url\("data:image\/png,PNG"\);c:url\("data:image\/svg\+xml,<svg id=%22a%22\/>#x"\);d:url\("http:[^"]*\/css\/missing.png"\);e:url\(#id\);f:url\(data:,a\)\}$/u,
        );
        expect(result.failures).toHaveLength(1);
    });

    it("keeps the layer, conditions and media of an @import", async () => {
        expect.hasAssertions();

        const result = await runCss(
            `@import "../a.css" layer(x) supports(display: grid) print;@import url(b/b.css);c{}`,
            {
                "a.css": ["text/css", `a{b:url("image.png")}`],
                "css/b/b.css": ["text/css", `@import "../../a.css";b{}`],
            },
        );

        expect(result.css).toMatch(
            /^@import "data:[^"]*" layer\(x\) supports\(display: grid\) print;@import url\("data:[^"]*"\);c\{\}$/u,
        );
        await expect(readImport(result.css)).resolves.toBe(
            `a{b:url("data:image/png,PNG")}`,
        );

        const inner = await readImport(result.css.slice(1));

        expect(inner).toMatch(/^@import "data:[^"]*";b\{\}$/u);
        await expect(readImport(inner)).resolves.toBe(
            `a{b:url("data:image/png,PNG")}`,
        );
        expect(result.requests.toSorted()).toStrictEqual([
            "a.css",
            "css/b/b.css",
            "image.png",
        ]);
    });

    it("takes the next font if one cannot be loaded", async () => {
        expect.hasAssertions();

        const result = await runCss(
            `@font-face{src:url(/1.woff2),url(/2.svg),url(/3.woff),url(/color.ttf)tech(color-COLRv1),url(/4.ttf),url(/5.ttf)}@font-face{src:url(data:,a),url(/6.ttf)}`,
            {
                "4.ttf": ["font/ttf", "4"],
                "5.ttf": ["font/ttf", "5"],
                "color.ttf": ["font/ttf", "c"],
            },
        );

        expect(result.css).toMatch(
            /url\("http:[^"]*3\.woff"\),url\("data:font\/ttf,c"\)tech\(color-COLRv1\),url\("data:font\/ttf,4"\),url\("http:[^"]*5\.ttf"\)/u,
        );
        expect(result.requests.toSorted()).toStrictEqual([
            "1.woff2",
            "3.woff",
            "4.ttf",
            "color.ttf",
        ]);
    });

    it("ends where stylesheets import each other", async () => {
        expect.hasAssertions();

        const result = await runCss(`@import "b.css";a{}`, {
            "css/b.css": ["text/css", `@import "main.css";b{}`],
        });

        await expect(readImport(result.css)).resolves.toBe(
            `@import "data:text/css,";b{}`,
        );
        expect(result.failures).toStrictEqual([]);
    });

    it("gives up on endless imports", async () => {
        expect.hasAssertions();

        const files = Object.fromEntries(
            Array.from({ length: 50 }, (_, index): [string, SiteFile] => [
                `css/${index}.css`,
                ["text/css", `@import "${index + 1}.css";`],
            ]),
        );
        const result = await runCss(`@import "0.css";`, files);

        expect(result.requests).toHaveLength(31);
        expect(result.failures).toStrictEqual([
            "style css/31.css: More than 32 stylesheets import each other",
        ]);
    });

    it("keeps stylesheets of different users apart", async () => {
        expect.hasAssertions();

        const { html } = await inline("http://a.test/", {
            html: "<link rel=stylesheet href=//a@b.test/><link rel=stylesheet href=//c@b.test/>",
            load: ({ username }) => new Response(Buffer.from(`${username}{}`)),
        });

        expect(html).toBe("<style>a{}</style><style>c{}</style>");
    });

    it("names what it gives up on without credentials", async () => {
        expect.hasAssertions();

        const { failures } = await inline("http://a.test/", {
            html: "<link rel=stylesheet href=a>",
            load: ({ pathname }) =>
                new Response(`@import "http://u:p@a.test${pathname}a#x";`, {
                    headers: { "content-type": "text/css" },
                }),
        });

        expect(failures.map(({ address }) => address)).toStrictEqual([
            `http://a.test/${"a".repeat(33)}`,
        ]);
    });

    it("passes the encoding on to imports", async () => {
        expect.hasAssertions();

        const latin1 = Buffer.from("a{b:'\u00E9'}", "latin1");
        const result = await runCss(
            `@charset "windows-1251";@import "a.css";`,
            { "css/a.css": ["text/css", latin1] },
        );

        await expect(readImport(result.css)).resolves.toBe("a{b:'\u0439'}");
    });

    it("passes the encoding of a byte order mark on to imports", async () => {
        expect.hasAssertions();

        const { html } = await run(
            "<link rel=stylesheet charset=windows-1251 href=a.css>",
            {
                "a.css": ["text/css", `\uFEFF@import "b.css";`],
                "b.css": ["text/css", "a{b:'\u00E9'}"],
            },
        );

        await expect(readImport(html)).resolves.toBe("a{b:'\u00E9'}");
    });

    it("counts a stylesheet once for each stylesheet around it", async () => {
        expect.hasAssertions();

        const { failures } = await inline("http://a.test/", {
            html: "<link rel=stylesheet href=1.css>",
            load: ({ pathname }) =>
                new Response(
                    Buffer.from(
                        pathname === "/3.css"
                            ? "#".repeat(100)
                            : `@import "${Number(pathname[1]) + 1}.css"`,
                    ),
                ),
            maxTotalSize: 200,
        });

        expect(failures.map(({ address }) => address)).toStrictEqual([
            "http://a.test/2.css",
        ]);
    });

    it.each(["a{}", ""])(
        "counts each import of '%s' as one use",
        async (text) => {
            expect.hasAssertions();

            const { failures } = await run(
                `<style>${"@import 'a.css';".repeat(50_001)}</style>`,
                { "a.css": ["text/css", text] },
            );

            expect(failures).toStrictEqual([]);
        },
    );

    it("counts the bytes of a stylesheet, not its characters", async () => {
        expect.hasAssertions();

        const { failures } = await inline("http://a.test/", {
            html: "<link rel=stylesheet href=a.css>",
            load: ({ pathname }) =>
                new Response(
                    Buffer.from(
                        pathname === "/a.css"
                            ? '@import "b.css";@import "b.css";'
                            : `/*${"\u754C".repeat(100)}*/`,
                    ),
                ),
            maxTotalSize: 400,
        });

        expect(failures.map(({ address }) => address)).toStrictEqual([
            "http://a.test/b.css",
        ]);
    });

    it("rewrites style elements and attributes in place", async () => {
        expect.hasAssertions();

        const result = await run(
            `<base href=css/><style media=print>a{b:url(../image.png)}</style><style>a{}</style><style type=text/less>a{b:url(x)}</style><p style='a:url("../image.png")' id=a><svg><style>a{b:"&lt;";c:url(../image.png)}</style><path style="fill:url(#a)"/></svg>`,
        );

        expect(result.html).toBe(
            `<base href=css/><style media=print>a{b:url("data:image/png,PNG")}</style><style>a{}</style><style type=text/less>a{b:url(x)}</style><p style="a:url(&quot;data:image/png,PNG&quot;)" id=a><svg><style>a{b:"&lt;";c:url("data:image/png,PNG")}</style><path style="fill:url(#a)"/></svg>`,
        );
    });

    it("rewrites the style attribute of a style element", async () => {
        expect.hasAssertions();

        const { html } = await run(
            "<style style=a:url(image.png)>b{}</style><p>",
        );

        expect(html).toBe(
            '<style style="a:url(&quot;data:image/png,PNG&quot;)">b{}</style><p>',
        );
    });

    it("does not let a file end the style element", async () => {
        expect.hasAssertions();

        const result = await run("<style>a{b:url(a.svg)}</style>", {
            "a.svg": ["image/svg+xml", "<svg><style>a{}</style></svg>"],
        });

        expect(result.html).toBe(
            `<style>a{b:url("data:image/svg+xml,<svg><style>a{}%3C/style></svg>")}</style>`,
        );
    });

    it("keeps the page's credentials out of links", async () => {
        expect.hasAssertions();

        const { html } = await inline("https://user:password@example.com/", {
            html: LINK,
            load: ({ pathname }) =>
                pathname.endsWith(".css")
                    ? new Response(Buffer.from("a{b:url(x.png)}"))
                    : new Response("", { status: 404 }),
        });

        expect(html).toBe(
            '<style>a{b:url("https://example.com/css/x.png")}</style>',
        );
    });
});
