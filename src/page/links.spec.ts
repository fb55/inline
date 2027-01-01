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
            "<a href=HTTPS://b.test><a href=#><a href=#c><a href=''><a href=mailto:a@b.test><a href=javascript:void(0)><a href=https://><svg><use href=#d /></svg><a ping='https://b.test/'><meta http-equiv=refresh content=5><meta http-equiv=refresh content='5; URL='><meta name=x content='1; url=y'>";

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

        // Charts name their filters so, as `#a` would be part of a `<base>`.
        const chart = await inline("https://a.test/b", {
            html: "<base href=/><p style='filter:url(/b#a)'><p style='filter:url(https://a.test/b#a)'>",
            load: () => new Response(""),
        });

        expect(chart.html).toBe(
            '<p style="filter:url(&quot;#a&quot;)"><p style="filter:url(&quot;#a&quot;)">',
        );
    });

    it("resolve against the first <base>, which goes", async () => {
        expect.hasAssertions();

        await expect(
            move(
                "<base href=/c/><base href=/d/ target=_blank><a href=e><a href='' ping=''><form action=''><a href=#f><svg><use href=#g /></svg>",
            ),
        ).resolves.toBe(
            '<base target=_blank><a href="https://a.test/c/e"><a href="https://a.test/c/" ping=\'\'><form action="https://a.test/b/page?q"><a href="https://a.test/c/#f"><svg><use href=#g /></svg>',
        );
    });

    it("send forms to the page they come from", async () => {
        expect.hasAssertions();

        await expect(
            move(
                "<base href=/c/><form></form><form action='' id=a><button><button formaction=''><input formaction=d>",
            ),
        ).resolves.toBe(
            '<form action="https://a.test/b/page?q"></form><form action="https://a.test/b/page?q" id=a><button><button formaction="https://a.test/b/page?q"><input formaction="https://a.test/c/d">',
        );
    });

    it("send forms to a part of the page they come from", async () => {
        expect.hasAssertions();

        await expect(
            move("<form action=#c><button formaction='?q#d'>"),
        ).resolves.toBe(
            '<form action="https://a.test/b/page?q#c"><button formaction="https://a.test/b/page?q#d">',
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

    it("in the text of a frame keep the base of the page", async () => {
        expect.hasAssertions();

        const frames =
            "<iframe srcdoc='<base href=/x><a href=b>'></iframe><iframe src=c></iframe>";
        const html = `<base href='/d/?e&amp;f'><iframe srcdoc='<base target=a><a href=b>'></iframe>${frames}`;

        await expect(move(html)).resolves.toBe(
            `<iframe srcdoc="<base href=&quot;https://a.test/d/?e&amp;amp;f&quot;><base target=a><a href=b>"></iframe>${frames.replace("src=c", 'src="https://a.test/d/c"')}`,
        );
        await expect(move(html, "file:///a")).resolves.toBe(html);
    });

    it("in the text of a frame do not become elements", async () => {
        expect.hasAssertions();

        await expect(
            move("<base href='x:\"><br>'><iframe srcdoc=a></iframe>"),
        ).resolves.toBe(
            '<iframe srcdoc="<base href=&quot;x:&amp;quot;><br>&quot;>a"></iframe>',
        );
    });

    it.each([
        ["C:/a/page", "C:/b/", "../b/e"],
        ["C:/a/page", "D:/b/", "file:///D:/b/e"],
        ["C:/a/page", "b/", "file:///b/e"],
        ["a/page", "a:b/", "./../a:b/e"],
        ["a/page", "b//c/", "../b//c/e"],
    ])("of a file on %s lead to %s", async (page, directory, link) => {
        expect.hasAssertions();

        const { html } = await inline(`file:///${page}`, {
            html: `<link rel=stylesheet href=file:///${directory}c.css>`,
            kinds: ["style"],
            load: () =>
                new Response("a{b:url(e)}", {
                    headers: { "content-type": "text/css" },
                }),
        });

        expect(html).toBe(`<style>a{b:url("${link}")}</style>`);
    });

    it("of a file work in the files it loads", async () => {
        expect.hasAssertions();

        const { html } = await inline("file:///a/b", {
            html: "<a href=.><a href=b/><style>@import 'c/d'</style><link rel='alternate stylesheet' href=c/e>",
            kinds: ["style"],
            load: ({ pathname }) =>
                new Response(Buffer.from(`${pathname}{e:url(f/)}`)),
        });

        expect(html).toBe(
            `<a href=.><a href=b/><style>@import "data:text/css,/a/c/d{e:url(%22file:///a/c/f/%22)}"</style><link rel='alternate stylesheet' href="data:text/css,/a/c/e{e:url(%22file:///a/c/f/%22)}">`,
        );
    });

    it("of a file stay relative", async () => {
        expect.hasAssertions();

        const css =
            "a{b:url(../x.png);c:url(./y:z.png);d:url(/w.png);e:url(.);f:url(..)}";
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
            '<a href=b><style>a{b:url("x.png");c:url("./css/y:z.png");d:url("../w.png");e:url("css/");f:url("./")}</style><script>document.currentScript&&this.Object.defineProperty(document.currentScript,"src",{value:new this.URL("c.js",this.document.baseURI).href});currentScript</script>',
        );
    });
});
