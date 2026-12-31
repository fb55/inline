import { describe, expect, it } from "vitest";

import { run } from "../test/run.js";
import { serve } from "../test/site.js";

const start =
    '<svg aria-hidden="true" width="0" height="0" style="position:absolute">';

describe("elements of other SVG images", () => {
    it("are copied once, with what they refer to", async () => {
        expect.hasAssertions();

        const { failures, html, requests } = await run(
            '<svg><use href="sprite.svg#a"/><use xlink:href="sprite.svg#a"/><use href="#own"/></svg>',
            {
                "sprite.svg": [
                    "image/svg+xml",
                    '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" fill="red"> <defs><linearGradient id="g"/><path id="p"/><path id="q"/></defs><symbol id="a" viewBox="0 0 1 1"><title>A &amp; &lt;</title><use href="#p"/><path fill="url(#g)" color="#p"/></symbol><symbol id="b"/></svg>',
                ],
            },
        );

        expect(failures).toStrictEqual([]);
        expect(requests).toStrictEqual(["sprite.svg"]);
        expect(html).toBe(
            `<svg><use href="#inline-1-a"/><use xlink:href="#inline-1-a"/><use href="#own"/></svg>${start}<g><svg fill="red"><defs><linearGradient id="inline-1-g"></linearGradient><path id="inline-1-p"></path></defs><symbol id="inline-1-a" viewBox="0 0 1 1"><title>A &amp; &lt;</title><use href="#inline-1-p"></use><path fill="url(#inline-1-g)" color="#p"></path></symbol></svg></g></svg>`,
        );
    });

    it("keep their styles and images to themselves", async () => {
        expect.hasAssertions();

        const { html } = await run(
            '<svg><use href="icons/sprite.svg#a"/></svg>',
            {
                "icons/dot.png": ["image/png", "DOT"],
                "icons/sprite.svg": [
                    "image/svg+xml",
                    "<svg><style>/* .x{ */ #a > .k, path { fill: url(#a); color: #a } @media (width > 1.5px) { g {} }</style><g id='a' class='k l'><image href='dot.png'/></g></svg>",
                ],
            },
        );

        expect(html).toBe(
            `<svg><use href="#inline-1-a"/></svg>${start}<g><style> #inline-1-a > .inline-1-k,:not(*){ fill: url(#inline-1-a); color: #a } @media (width > 1.5px) {:not(*){} }</style><svg><g id="inline-1-a" class="inline-1-k inline-1-l"><image href="data:image/png,DOT"></image></g></svg></g></svg>`,
        );
    });

    it("keep their animations to themselves", async () => {
        expect.hasAssertions();

        const { html } = await run('<svg><use href="sprite.svg#a"/></svg>', {
            "sprite.svg": [
                "image/svg+xml",
                "<svg><style>@keyframes spin { from, 50% { top: 0 } to { top: 1px } } .k { animation: 1s spin }</style><g id='a' class='k' style='animation: spin 2s'/></svg>",
            ],
        });

        expect(html).toContain('style="animation: inline-1-spin 2s"');
        expect(html).toContain(
            "<style>@keyframes inline-1-spin { from, 50% { top: 0 } to { top: 1px } } .inline-1-k { animation: 1s inline-1-spin }</style>",
        );
    });

    it("keep the order of their styles", async () => {
        expect.hasAssertions();

        const { html } = await run('<svg><use href="sprite.svg#a"/></svg>', {
            "sprite.svg": [
                "image/svg+xml",
                "<svg><g><style>.a{fill:red}</style></g><style>.a{fill:lime}</style><path id='a' class='a'/></svg>",
            ],
        });

        expect(html).toContain(
            "<style>.inline-1-a{fill:red}</style><style>.inline-1-a{fill:lime}</style>",
        );
    });

    it("load their images from where the file is", async () => {
        expect.hasAssertions();

        const { failures, requests } = await run(
            '<svg><use href="icons.svg#a"/></svg>',
            {
                "art/dot.png": ["image/png", "DOT"],
                "art/icons.svg": [
                    "image/svg+xml",
                    '<svg><image id="a" href="dot.png"/></svg>',
                ],
                "icons.svg": (_request, response) => {
                    response.writeHead(302, { location: "/art/icons.svg" });
                    response.end();
                },
            },
        );

        expect(failures).toStrictEqual([]);
        expect(requests).toStrictEqual([
            "icons.svg",
            "art/icons.svg",
            "art/dot.png",
        ]);
    });

    it("are cut off where they are too deep", async () => {
        expect.hasAssertions();

        const depth = 5000;
        const { html } = await run('<svg><use href="sprite.svg#a"/></svg>', {
            "sprite.svg": [
                "image/svg+xml",
                `<svg id="a">${"<g>".repeat(depth)}${"</g>".repeat(depth)}</svg>`,
            ],
        });

        expect(html.match(/<g>/gu)).toHaveLength(256);
    });

    it("come without what does not work in a <use>", async () => {
        expect.hasAssertions();

        const { html } = await run('<svg><use href="sprite.svg#a"/></svg>', {
            "sprite.svg": [
                "image/svg+xml",
                '<svg><g id="a" onload="x()" ONCLICK="x()"><script>x()</script><a href="javascript:x()"><path/></a><foreignObject><img src="x" onerror="x()"/></foreignObject><path d="&quot;>&lt;script>"/></g></svg>',
            ],
        });

        expect(html).toBe(
            `<svg><use href="#inline-1-a"/></svg>${start}<g><svg><g id="inline-1-a"><path d="&quot;&gt;&lt;script&gt;"></path></g></svg></g></svg>`,
        );
    });

    it("have to be from the origin of the page, whatever its <base> says", async () => {
        expect.hasAssertions();

        const { base } = await serve({
            "s.svg": ["image/svg+xml", '<svg><g id="a"/></svg>'],
        });
        const { failures, html, requests } = await run(
            `<svg><use href="/moved.svg#a"/></svg><base href="${base}"><svg><use href="s.svg#a"/></svg>`,
            {
                "moved.svg": (_request, response) => {
                    response.writeHead(302, { location: `${base}s.svg` }).end();
                },
            },
        );

        expect(failures).toStrictEqual([
            "image moved.svg: The image is not from the origin of the page",
        ]);
        expect(requests).toStrictEqual(["moved.svg"]);
        expect(html).not.toContain("inline-");
    });

    it("stay links if they are not there", async () => {
        expect.hasAssertions();

        const page =
            '<svg><use href="sprite.svg#x"/><use href="sprite.svg#y"/><use href="http://b.test/s.svg#a"/><use href="missing.svg#a"/></svg>';
        const { failures, html } = await run(page, {
            "sprite.svg": ["image/svg+xml", "<svg/>"],
        });

        expect(html).toBe(page);
        expect(failures).toStrictEqual([
            "image sprite.svg: The image has no element #x",
            "image sprite.svg: The image has no element #y",
            "image missing.svg: The server answered 404 (Not Found)",
        ]);
    });
});
