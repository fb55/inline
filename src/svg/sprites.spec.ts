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
                    '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" fill="red"> <defs><linearGradient id="g"/><path id="p"/><path id="q"/></defs><symbol id="a" viewBox="0 0 1 1"><title>A</title><text>A &amp; &lt;</text><use href="#p"/><path fill="url(#g)" color="#p"/></symbol><symbol id="b"/></svg>',
                ],
            },
        );

        expect(failures).toStrictEqual([]);
        expect(requests).toStrictEqual(["sprite.svg"]);
        expect(html).toBe(
            `<svg><use href="#inline-1-a"/><use xlink:href="#inline-1-a"/><use href="#own"/></svg>${start}<linearGradient id="inline-1-g"></linearGradient><path id="inline-1-p"></path><symbol id="inline-1-a" viewBox="0 0 1 1"><title>A</title><text>A &amp; &lt;</text><use href="#inline-1-p"></use><path fill="url(#inline-1-g)" color="#p"></path></symbol></svg>`,
        );
    });

    it("come without what does not work in a <use>", async () => {
        expect.hasAssertions();

        const { html } = await run('<svg><use href="sprite.svg#a"/></svg>', {
            "sprite.svg": [
                "image/svg+xml",
                '<svg><style>*{display:none}</style><g id="a" class="b" onload="x()" ONCLICK="x()"><title>A <b><image src="x"/>&lt;b></b></title><style>@import "x"</style><script>x()</script><a href="javascript:x()"><path/></a><foreignObject><img src="x" onerror="x()"/></foreignObject><path d="&quot;>&lt;script>" fill="url(#own)"/></g></svg>',
            ],
        });

        expect(html).toBe(
            `<svg><use href="#inline-1-a"/></svg>${start}<g id="inline-1-a"><title>A &lt;b></title><path d="&quot;>&lt;script>" fill="url(#inline-1-own)"></path></g></svg>`,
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

    it("stay links if they cannot be copied", async () => {
        expect.hasAssertions();

        const page =
            '<svg><use href="sprite.svg#x"/><use href="sprite.svg#y"/><use href="http://b.test/s.svg#a"/><use href="missing.svg#a"/><use href="files.svg#a"/></svg><template><svg><use href="sprite.svg#a"/></svg></template>';
        const { failures, html } = await run(page, {
            "files.svg": [
                "image/svg+xml",
                '<svg><image id="a" href="a.png"/></svg>',
            ],
            "sprite.svg": ["image/svg+xml", '<svg><g id="a"/></svg>'],
        });

        expect(html).toBe(page);
        expect(failures).toStrictEqual([
            "image sprite.svg: The image has no element #x",
            "image sprite.svg: The image has no element #y",
            "image missing.svg: The server answered 404 (Not Found)",
            "image files.svg: The image needs other files",
        ]);
    });
});
