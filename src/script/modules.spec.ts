import { describe, expect, it } from "vitest";

import { inline } from "../index.js";
import { run } from "../test/run.js";
import type { SiteFile } from "../test/site.js";

/**
 * Files with JavaScript.
 *
 * @param paths - The path and the text of each.
 * @returns The files.
 */
function scripts(
    ...paths: [path: string, code: string][]
): Record<string, SiteFile> {
    return Object.fromEntries(
        paths.map(([path, code]) => [path, ["text/javascript", code]]),
    );
}

describe("modules", () => {
    it("go into an import map with all they import", async () => {
        expect.hasAssertions();

        const { failures, html, requests } = await run(
            "<p><script type=module src=js/a.js crossorigin></script>",
            scripts(
                ["js/a.js", "import './b.js';export * from '../c.js';"],
                ["js/b.js", "import './a.js';"],
                ["c.js", "import('./js/b.js?x');"],
                ["js/b.js?x", "import.meta.url;"],
            ),
        );

        expect(failures).toStrictEqual([]);
        expect(html).toBe(
            `<p><script type="importmap">{"imports":{"http://site/js/a.js":"data:text/javascript,import %22http://site/js/b.js%22;export * from %22http://site/c.js%22;","http://site/js/b.js":"data:text/javascript,import %22http://site/js/a.js%22;","http://site/c.js":"data:text/javascript,import(%22http://site/js/b.js?x%22);","http://site/js/b.js?x":"data:text/javascript,%22http://site/js/b.js?x%22;"}}</script><script type=module>import "http://site/js/a.js";</script>`,
        );
        expect(requests).toHaveLength(4);
    });

    it("follow the import map of the page", async () => {
        expect.hasAssertions();

        const { html } = await run(
            '<script type=importmap>{"imports":{"a":"./a.js","b/":"/b/"},"scopes":{"/b/":{"a":"/c.js"}}}</script><script type=module>import "a"; import "b/x.js"; import "unknown";</script>',
            scripts(["a.js", "1"], ["b/x.js", 'import "a"'], ["c.js", "3"]),
            { absoluteLinks: true },
        );

        expect(html).toBe(
            `<script type="importmap">{"imports":{"a":"http://site/a.js","b/":"http://site/b/","http://site/a.js":"data:text/javascript,1","http://site/b/x.js":"data:text/javascript,import %22http://site/c.js%22","http://site/c.js":"data:text/javascript,3"},"scopes":{"http://site/b/":{"a":"http://site/c.js"}}}</script><script type=module>import "http://site/a.js"; import "http://site/b/x.js"; import "unknown";</script>`,
        );
    });

    it("stay links if they cannot be loaded", async () => {
        expect.hasAssertions();

        const { failures, html } = await run(
            "<script type=module src=page.js></script><script type=module src=missing.js></script>",
            {
                "page.js": ["text/javascript", "import './text.js'"],
                "text.js": ["text/plain", ""],
            },
        );

        expect(html).toBe(
            `<script type="importmap">{"imports":{"http://site/page.js":"data:text/javascript,import %22http://site/text.js%22"}}</script><script type=module>import "http://site/page.js";</script><script type=module src=missing.js></script>`,
        );
        expect(failures).toStrictEqual([
            "script missing.js: The server answered 404 (Not Found)",
            "script text.js: The type of the module is text/plain",
        ]);
    });

    it("are apart even if they have the same text", async () => {
        expect.hasAssertions();

        const { html } = await run(
            '<script type=module nonce=x>import "./a.js"; import "./b.js"; import "./d.js"; import c from "./c.json" with { type: "json" }</script>',
            {
                ...scripts(["a.js", "1"], ["b.js", "1"], ["d.js", "1"]),
                "c.json": ["application/json", "[]"],
            },
        );

        expect(html).toBe(
            '<script type="importmap" nonce="x">{"imports":{"http://site/a.js":"data:text/javascript,1","http://site/b.js":"data:text/javascript,1#1","http://site/d.js":"data:text/javascript,1#2","http://site/c.json":"data:application/json,[]"}}</script><script type=module nonce=x>import "http://site/a.js"; import "http://site/b.js"; import "http://site/d.js"; import c from "http://site/c.json" with { type: "json" }</script>',
        );
    });

    it("get full addresses in scripts that are not modules", async () => {
        expect.hasAssertions();

        const { html, requests } = await run(
            "<script src=js/a.js></script><script>'import(1)'</script>",
            scripts(["js/a.js", "import('./b.js')"]),
        );

        expect(html).toBe(
            "<script>import(\"http://site/js/b.js\")</script><script>'import(1)'</script>",
        );
        expect(requests).toStrictEqual(["js/a.js"]);
    });

    it("only get full addresses if scripts are not inlined", async () => {
        expect.hasAssertions();

        const { html } = await run(
            '<script type=importmap>{"imports":{"a":"/a.js"}}</script><script type=module>import "a"; import.meta.url</script><script type=module src=b.js></script>',
            {},
            { absoluteLinks: true, kinds: [] },
        );

        expect(html).toBe(
            '<script type="importmap">{"imports":{"a":"http://site/a.js"}}</script><script type=module>import "http://site/a.js"; "http://site/"</script><script type=module src="http://site/b.js"></script>',
        );
    });

    it("do not name the directories of a file", async () => {
        expect.hasAssertions();

        const { html } = await inline("file:///secret/page.html", {
            html: '<script type=importmap>{"imports":{"b":"./js/b.js"}}</script><script type=module src=js/a.js></script>',
            load: () =>
                new Response('import "../../c.js"; import.meta.url', {
                    headers: { "content-type": "text/javascript" },
                }),
        });

        expect(html).not.toContain("secret");
        expect(html).toContain(
            '"b":"./js/b.js","inline:./js/a.js":"data:text/javascript,import %22inline:../c.js%22; new URL(%22js/a.js%22,document.baseURI).href"',
        );
    });
});
