import { describe, expect, it } from "vitest";

import { inline } from "../index.js";
import { run } from "../test/run.js";

/**
 * Inline a page that loads nothing.
 *
 * @param html - The page.
 * @param address - The address of the page.
 * @returns The page with full addresses.
 */
async function move(
    html: string,
    address = "https://a.test/b/page?q",
): Promise<string> {
    const result = await inline(address, { html, kinds: [] });
    return result.html;
}

describe("links", () => {
    it("get full addresses", async () => {
        expect.hasAssertions();

        await expect(
            move(
                "<a href=../c ping='d //e.test/'><form action=?f><q cite=/g><iframe src=h></iframe><object data=i></object><img src=j srcset='k, l 2x'><link rel=next href=m><meta http-equiv=Refresh content='5; URL=\"n\"'><button formaction=o><p data-x=y href=z><svg><use href=p#q /><a xlink:href=r /></svg>",
            ),
        ).resolves.toBe(
            '<a href="https://a.test/c" ping="https://a.test/b/d https://e.test/"><form action="https://a.test/b/page?f"><q cite="https://a.test/g"><iframe src="https://a.test/b/h"></iframe><object data="https://a.test/b/i"></object><img src="https://a.test/b/j" srcset="https://a.test/b/k, https://a.test/b/l 2x"><link rel=next href="https://a.test/b/m"><meta http-equiv=Refresh content="5; URL=https://a.test/b/n"><button formaction="https://a.test/b/o"><p data-x=y href=z><svg><use href="https://a.test/b/p#q" /><a xlink:href="https://a.test/b/r" /></svg>',
        );
    });

    it("stay as they are if they work from anywhere", async () => {
        expect.hasAssertions();

        const html =
            "<a href=HTTPS://b.test><a href=#><a href=#c><a href=''><a href=mailto:a@b.test><a href=javascript:void(0)><a href=https://><svg><use href=#d /></svg><meta http-equiv=refresh content=5><meta name=x content='1; url=y'>";

        await expect(move(html)).resolves.toBe(html);
    });

    it("lead to parts of the page itself", async () => {
        expect.hasAssertions();

        await expect(
            move(
                "<a href='?q#a'><a href=https://a.test/b/page?q#b><a href=?q>",
            ),
        ).resolves.toBe(
            '<a href="#a"><a href="#b"><a href="https://a.test/b/page?q">',
        );
    });

    it("resolve against the first <base>, which goes", async () => {
        expect.hasAssertions();

        await expect(
            move(
                "<base href=/c/><base href=/d/ target=_blank><a href=e><a href='' ping=''><form action=''><a href=#f><svg><use href=#g /></svg>",
            ),
        ).resolves.toBe(
            '<base target=_blank><a href="https://a.test/c/e"><a href="https://a.test/c/" ping=\'\'><form action=\'\'><a href="https://a.test/c/#f"><svg><use href=#g /></svg>',
        );
    });

    it("do not have the credentials of the page", async () => {
        expect.hasAssertions();

        await expect(
            move(
                "<a href=c><a href=//d:e@f.test/>",
                "https://user:secret@a.test/b",
            ),
        ).resolves.toBe(
            '<a href="https://a.test/c"><a href="https://d:e@f.test/">',
        );
    });

    it("are left when a resource cannot be loaded", async () => {
        expect.hasAssertions();

        const result = await run(
            "<img src=missing.png><script src=missing.js></script><style>a{b:url(missing.png)}</style><p style='a:url(missing.png)'>",
            {},
            { absoluteLinks: true },
        );

        expect(result.html).toBe(
            '<img src="http://site/missing.png"><script src="http://site/missing.js"></script><style>a{b:url("http://site/missing.png")}</style><p style="a:url(&quot;http://site/missing.png&quot;)">',
        );
    });

    it("of a file stay relative", async () => {
        expect.hasAssertions();

        const css = "a{b:url(../x.png);c:url(./y:z.png);d:url(/w.png)}";
        const { html } = await inline("file:///a/page.html", {
            html: "<a href=b><link rel=stylesheet href=css/style.css><script src=c.js></script>",
            kinds: ["script", "style"],
            load: (_address, { kind }) =>
                new Response(kind === "style" ? css : "currentScript", {
                    headers: {
                        "content-type": `text/${kind === "style" ? "css" : "javascript"}`,
                    },
                }),
        });

        expect(html).toBe(
            '<a href=b><style>a{b:url("x.png");c:url("./css/y:z.png");d:url("../w.png")}</style><script>;document.currentScript&&Object.defineProperty(document.currentScript,"src",{value:new URL("c.js",document.baseURI).href});currentScript</script>',
        );
    });
});
