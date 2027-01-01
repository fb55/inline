import { setImmediate } from "node:timers/promises";

import { describe, expect, it } from "vitest";

import { InlineStream, inline } from "../index.js";
import { files, run } from "../test/run.js";
import { serve } from "../test/site.js";

describe("tags that only fit the original page", () => {
    it("drops preloads of what is inlined", async () => {
        expect.hasAssertions();

        const html =
            '<link rel=modulepreload href=x.js><link rel=preload as=font href=x.woff2><link rel=preload as=fetch href=x.json><link rel="preload icon" as=image href=image.png><link rel="preload next" as=image href=x>';

        await expect(run(html, {}, { kinds: [] })).resolves.toMatchObject({
            html,
        });
        await expect(run(html)).resolves.toMatchObject({
            html: '<link rel=preload as=fetch href=x.json><link rel="icon" as=image href="data:image/png,PNG"><link rel="next" as=image href=x>',
        });
        await expect(
            run(
                "<link rel=preload as=style href=style.css onload=\"this.rel='stylesheet'\">",
            ),
        ).resolves.toMatchObject({
            html: '<link rel=preload as=style href="data:text/css,p { color: red; }" onload="this.rel=\'stylesheet\'">',
        });
    });

    it("keeps preloads that run code, with their files", async () => {
        expect.hasAssertions();

        const { html } = await run(
            "<link rel=preload as=style href=style.css onerror=a()><link rel=preload as=script href=script.js onload=a()><link rel=preload as=image href=missing.png onerror=a()>",
        );

        expect(html).toBe(
            '<link rel=preload as=style href="data:text/css,p { color: red; }" onerror=a()><link rel=preload as=script href="data:text/javascript,alert(1);" onload=a()><link rel=preload as=image href=missing.png onerror=a()>',
        );
    });

    it("leaves preloads of a set of images that run code", async () => {
        expect.hasAssertions();

        const page =
            '<link rel=preload as=image href=old.png imagesrcset="image.png 9w" onload=a()>';
        const { html, requests } = await run(page, {}, { strict: true });

        expect(html).toBe(page);
        expect(requests).toStrictEqual([]);
    });

    it("gives a script its address, also after a preload", async () => {
        expect.hasAssertions();

        const { html } = await run(
            "<link rel=preload as=script href=a.js onload=a()>",
            { "a.js": ["text/javascript", "currentScript"] },
        );

        expect(html).toMatch(
            /^<link rel=preload as=script href="data:text\/javascript,document.currentScript&amp;&amp;.*a\.js.*;currentScript" onload=a\(\)>$/u,
        );
    });

    it("drops a content security policy if something is inlined", async () => {
        expect.hasAssertions();

        const policy =
            "<meta http-equiv=Content-Security-Policy content=\"default-src 'self'\">";
        const results = await Promise.all(
            ["image.png", "missing.png", ""].map(async (name) => {
                const { html } = await run(`${policy}<img src="${name}">`);
                return html;
            }),
        );

        expect(results).toStrictEqual([
            '<img src="data:image/png,PNG">',
            `${policy}<img src="missing.png">`,
            `${policy}<img src="">`,
        ]);
    });

    it("drops a policy if only the last fallback font can be loaded", async () => {
        expect.hasAssertions();

        const policy = "font-src https: data:";
        const { html, removedPolicies } = await inline("https://site.test/", {
            // Otherwise, the new links alone change the style.
            absoluteLinks: false,
            html: `<meta http-equiv="Content-Security-Policy" content="${policy}"><style>@font-face{font-family:Body;src:url(/a.woff2),url(/b.woff2),url(/c.woff)}</style>`,
            load: ({ pathname }) =>
                pathname === "/c.woff"
                    ? new Response("W", {
                          headers: { "Content-Type": "font/woff" },
                      })
                    : new Response(null, { status: 404 }),
        });

        expect(html).toContain("data:font/woff,W");
        expect(removedPolicies).toStrictEqual([policy]);
    });

    it("drops a content security policy if a script or style changes", async () => {
        expect.hasAssertions();

        const policy =
            "<meta http-equiv=Content-Security-Policy content=\"default-src 'sha256-A'\">";
        const results = await Promise.all(
            [
                "<script>import('./a.js')</script>",
                "<script>a()</script>",
                "<style>a{b:url(c.png)}</style>",
                "<style>a{}</style>",
                "<p style=b:url(c.png)>",
                "<p style=b:c>",
            ].map(async (element) => {
                const { html } = await run(
                    policy + element,
                    {},
                    { absoluteLinks: true, kinds: [] },
                );
                return html;
            }),
        );

        expect(results).toStrictEqual([
            '<script>import("http://site/a.js")</script>',
            `${policy}<script>a()</script>`,
            '<style>a{b:url("http://site/c.png")}</style>',
            `${policy}<style>a{}</style>`,
            '<p style="b:url(&quot;http://site/c.png&quot;)">',
            `${policy}<p style=b:c>`,
        ]);
    });

    it("keeps a content security policy if a style stays as it is", async () => {
        expect.hasAssertions();

        const page =
            '<meta http-equiv=Content-Security-Policy content="style-src \'sha256-A\'"><style>a{b:url(missing.png)}</style><p style="b:url(missing.png)">';
        const { failures, html } = await run(page);

        expect(failures).toHaveLength(1);
        expect(html).toBe(page);
    });

    it("lists the policies it removes, or keeps them if asked", async () => {
        expect.hasAssertions();

        const policies =
            '<meta http-equiv=Content-Security-Policy content="img-src &quot;"><meta http-equiv=content-security-policy content=b>';

        await expect(
            run(`${policies}<img src=image.png>`),
        ).resolves.toMatchObject({
            html: '<img src="data:image/png,PNG">',
            removedPolicies: ['img-src "', "b"],
        });
        await expect(
            run(`${policies}<img src=missing.png>`),
        ).resolves.toMatchObject({ removedPolicies: [] });
        await expect(
            run(`${policies}<img src=image.png>`, {}, { keepPolicies: true }),
        ).resolves.toMatchObject({
            html: `${policies}<img src="data:image/png,PNG">`,
            removedPolicies: [],
        });
    });

    it("streams a page that it does not have to hold back", async () => {
        expect.hasAssertions();

        const page =
            "<meta charset=utf-8><meta http-equiv=content-security-policy content=a><template><p>";
        let text = "";
        let early = "";

        /**
         * Send the page, and see what is back before it ends.
         *
         * @yields The page.
         */
        async function* send(): AsyncGenerator<string> {
            yield page;
            await setImmediate();
            early = text;
        }

        const stream = new InlineStream("https://example.com/", {
            absoluteLinks: false,
            keepPolicies: true,
            kinds: ["style"],
        });
        const result = ReadableStream.from(send()).pipeThrough(stream);
        for await (const part of result) text += Buffer.from(part).toString();

        expect(early).toBe(page);
    });

    it("decides about a policy at the end of a stream", async () => {
        expect.hasAssertions();

        const { base } = await serve(files);
        const policy = "<meta http-equiv=content-security-policy content=a>";
        const results = await Promise.all(
            ["", "<img src=image.png>"].map(async (more) => {
                const page = [
                    policy.slice(0, 9),
                    `${policy.slice(9)}<img src=${base}no.png>`,
                    more,
                ];
                const stream = new InlineStream(base);
                const response = new Response(
                    ReadableStream.from(page).pipeThrough(stream),
                );
                const text = await response.text();
                return [text.includes(policy), stream.removedPolicies];
            }),
        );

        expect(results).toStrictEqual([
            [true, []],
            [false, ["a"]],
        ]);
    });
});
