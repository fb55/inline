import { setTimeout } from "node:timers/promises";

import { describe, expect, it, vi } from "vitest";

import { inline } from "../index.js";
import { run } from "../test/run.js";
import type { SiteFile } from "../test/site.js";
import { hasDefault } from "./imports.js";

vi.mock(import("./imports.js"), { spy: true });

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
            `<p><script type="importmap">{"imports":{"http://site/c.js":"data:text/javascript,import(%22http://site/js/b.js?x%22);","http://site/js/a.js":"data:text/javascript,import %22http://site/js/b.js%22;export * from %22http://site/c.js%22;","http://site/js/b.js":"data:text/javascript,import %22http://site/js/a.js%22;","http://site/js/b.js?x":"data:text/javascript,import.meta.url=new globalThis.URL(%22js/b.js?x%22,globalThis.document.baseURI).href;import.meta.url;"}}</script><script type=module>import "http://site/js/a.js";</script>`,
        );
        expect(requests).toHaveLength(4);
    });

    it("keep the load event of their element", async () => {
        expect.hasAssertions();

        const { html } = await run(
            "<link rel=modulepreload href=a.js><link rel=modulepreload onload=b() href=a.js><script type=module onload=a() src=a.js></script>",
            scripts(["a.js", "1"]),
        );

        expect(html).toBe(
            `<link rel=modulepreload onload=b() href="data:text/javascript,1"><script type="importmap">{"imports":{"http://site/a.js":"data:text/javascript,1"}}</script><script type=module onload=a() src="data:text/javascript,import %22http://site/a.js%22;"></script>`,
        );
    });

    it("are checked for each element", async () => {
        expect.hasAssertions();

        const { failures, html } = await run(
            "<script type=module>import './a.js'</script><script type=module integrity=sha256-A src=a.js></script><script type=module>import './b.json' with { type: 'json' }; import './b.json'</script>",
            { ...scripts(["a.js", "1"]), "b.json": ["application/json", "[]"] },
        );

        expect(html).toContain(
            "<script type=module integrity=sha256-A src=a.js></script>",
        );
        expect(html).toContain(
            '{"http://site/a.js":"data:text/javascript,1","http://site/b.json":"data:application/json,[]"}',
        );
        expect(failures).toStrictEqual([
            "script a.js: The resource does not match its integrity attribute",
            "script b.json: The type of the module is application/json",
        ]);
    });

    it("keep the fragment of their address", async () => {
        expect.hasAssertions();

        const { html } = await run(
            "<script type=module>import './a.js#b'</script>",
            scripts(["a.js", "import.meta"]),
        );

        expect(html).toContain(
            '"http://site/a.js#b":"data:text/javascript,import.meta.url=new globalThis.URL(%22a.js%23b%22,globalThis.document.baseURI).href;import.meta"',
        );
    });

    it("follow the import map of the page", async () => {
        expect.hasAssertions();

        const { html } = await run(
            '<script type=importmap>{"imports":{"a":"./a.js","b/":"/b/"},"scopes":{"/b/":{"a":"/c.js"}}}</script><script type=module>import "a"; import "b/x.js"; import "b/../c.js"; import "unknown";</script>',
            scripts(["a.js", "1"], ["b/x.js", 'import "a"'], ["c.js", "3"]),
            { absoluteLinks: true },
        );

        expect(html).toBe(
            `<script type="importmap">{"imports":{"a":"data:text/javascript,export*from%22http://site/a.js%22;","b/":"http://site/b/","http://site/a.js":"data:text/javascript,1","http://site/b/x.js":"data:text/javascript,import %22http://site/c.js%22","http://site/c.js":"data:text/javascript,3"},"scopes":{"http://site/b/":{"a":"data:text/javascript,export*from%22http://site/c.js%22;"}}}</script><script type=module>import "http://site/a.js"; import "http://site/b/x.js"; import "b/../c.js"; import "unknown";</script>`,
        );
    });

    it("keep their file if the import map has another one for its address", async () => {
        expect.hasAssertions();

        const page =
            '<script type=importmap>{"imports":{"a":"/b.js"},"scopes":{"/":{"/b.js":"/c.js"}}}</script><script type=module>import "a"; import "/b.js"; import "/d.js"</script>';
        const map =
            '"a":"http://site/b.js"},"scopes":{"http://site/":{"http://site/b.js":"http://site/c.js"}}}';
        const files = scripts(["b.js", "2"], ["c.js", "3"], ["d.js", "4"]);
        const aliases = map
            .replace(
                '"http://site/b.js"',
                '"data:text/javascript,export*from%22inline:http://site/b.js%22;"',
            )
            .replace(
                ':"http://site/c.js"',
                ':"data:text/javascript,export*from%22http://site/c.js%22;"',
            );
        const inlined = await run(page, files, { absoluteLinks: true });
        const linked = await run(page, {}, { absoluteLinks: true, kinds: [] });
        const missing = await run(page, {}, { absoluteLinks: true });

        expect(inlined.html).toBe(
            `<script type="importmap">{"imports":{${aliases.replace("}", ',"inline:http://site/b.js":"data:text/javascript,2","http://site/c.js":"data:text/javascript,3","http://site/d.js":"data:text/javascript,4"}')}</script><script type=module>import "inline:http://site/b.js"; import "http://site/c.js"; import "http://site/d.js"</script>`,
        );

        const links = `<script type="importmap">{"imports":{${map.replace("}", ',"inline:http://site/b.js":"http://site/b.js"}')}</script><script type=module>import "inline:http://site/b.js"; import "http://site/c.js"; import "http://site/d.js"</script>`;

        expect(linked.html).toBe(links);
        expect(missing.html).toBe(links);
    });

    it("have their default export under the names of the import map", async () => {
        expect.hasAssertions();

        vi.mocked(hasDefault).mockClear();

        const { html } = await run(
            '<script type=importmap>{"imports":{"a":"/a.js","b":"/b.js","c":"/c.json","d":"/a.js"}}</script><script type=module>import "a"; import "b"; import "c" with { type: "json" }</script>',
            {
                ...scripts(
                    ["a.js", String.raw`export { a as "d\u0065fault" }`],
                    ["b.js", "let b = { default: 1 }"],
                ),
                "c.json": ["application/json", "[]"],
            },
        );

        expect(html).toContain(
            '{"a":"data:text/javascript,export*from%22http://site/a.js%22;export{default}from%22http://site/a.js%22;","b":"data:text/javascript,export*from%22http://site/b.js%22;","c":"data:application/json,[]","d":"data:text/javascript,export*from%22http://site/a.js%22;export{default}from%22http://site/a.js%22;",',
        );
        // Once for each module, not for each name.
        expect(hasDefault).toHaveBeenCalledTimes(2);
    });

    it("stay different JSON files, and count each time", async () => {
        expect.hasAssertions();

        const { failures, html } = await run(
            '<script type=importmap>{"imports":{"a":"/a.json","b":"/b.json","c":"/b.json"}}</script><script type=module>import "a" with { type: "json" }; import "b" with { type: "json" }</script>',
            {
                "a.json": ["application/json", "[]"],
                "b.json": ["application/json", "[]"],
            },
            { maxTotalSize: 8 },
        );

        expect(failures).toHaveLength(1);
        expect(html).toContain(
            '{"a":"data:application/json,[]","b":"data:application/json,[]#1","c":"http://site/b.json","http://site/a.json":"data:application/json,[]","http://site/b.json":"data:application/json,[]#1"}',
        );
    });

    it("in a <template> have the import map before it", async () => {
        expect.hasAssertions();

        const module = "<script type=module src=a.js></script>";
        const own =
            '<script type=importmap>{"imports":{"http://site/a.js":"/b.js"}}</script>';
        const { html } = await run(
            `<template></template><p><template><b><template>${own}</template>${module}</template>${module}`,
            scripts(["a.js", "1"]),
        );
        const shadow = await run(
            `<div><template shadowrootmode=OPEN><p>${module}<script type=importmap>{"imports":{"a":"/b.js"}}</script></template></div>`,
            scripts(["a.js", "1"]),
        );
        const open = await run("<template><svg>");

        const remove =
            '<script slot="inline-importmap">document.currentScript.previousSibling.remove();document.currentScript.remove()</script>';
        const map = `<script type="importmap" slot="inline-importmap">{"imports":{"http://site/a.js":"data:text/javascript,1"}}</script>${remove}`;
        const script =
            '<script type=module>import "http://site/a.js";</script>';

        expect(html).toBe(
            `<template></template><p>${map}<template><b><template>${own}</template>${script}</template>${script}`,
        );
        expect(shadow.html).toBe(
            `<div><script type="importmap" slot="inline-importmap">{"imports":{"a":"http://site/b.js","http://site/a.js":"data:text/javascript,1"}}</script>${remove}<template shadowrootmode=OPEN><p>${script}</template></div>`,
        );
        expect(open.html).toBe("<template><svg>");
    });

    it("leave the text of their element", async () => {
        expect.hasAssertions();

        const { html } = await run(
            "<script type=module src=a.js>text</script>",
            scripts(["a.js", "1"]),
        );

        expect(html).toContain(
            '<script type=module src="data:text/javascript,import %22http://site/a.js%22;">text</script>',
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

    it("need a type if a server sends them", async () => {
        expect.hasAssertions();

        const { failures } = await run(
            "<script type=module src=a.js></script><script type=module src=b></script>",
            { "a.js": ["", "1"] },
            {
                load: ({ pathname }) =>
                    pathname === "/b"
                        ? new Response(Buffer.from("2"))
                        : undefined,
            },
        );

        expect(failures).toStrictEqual(["script a.js: The module has no type"]);
    });

    it.each([
        ["<script type=module src=/c/d.js></script>", "/c/d.js"],
        ["<script type=module>import '/c/d.js'</script>", "/c/d.js"],
        ["<script type=module src=c/d.js></script>", "c/d.js"],
        [
            "<script type=module src=/e.js></script><script type=module src=c/d.js></script>",
            "c/d.js",
        ],
        ["<script type=module src=/c/e.js></script>", "/c/d.js"],
    ])(
        "know where they are if a server has %s under several paths",
        async (page, link) => {
            expect.hasAssertions();

            const { html } = await inline("https://a.test/b", {
                absoluteLinks: false,
                html: page,
                load: ({ pathname }) =>
                    new Response(
                        pathname === "/c/e.js"
                            ? 'import"./d.js"'
                            : "import.meta",
                        { headers: { "content-type": "text/javascript" } },
                    ),
            });

            expect(html).toContain(`URL(%22${link}%22,`);
        },
    );

    it.each(["https://a.test/", "file:///a.html"])(
        "give %s the same text in whatever order they arrive",
        async (page) => {
            expect.hasAssertions();

            const files: Record<string, string> = {
                "/a.js": 'import "./c.js"; import "./shared.js"',
                "/b.js": 'import "./d.js"; import "./shared.js"',
                "/deep.js": "import.meta",
                "/shared.js": 'import "./deep.js"',
            };
            const pages = ["/a.js", "/b.js"].map(async (last) => {
                const { html } = await inline(page, {
                    absoluteLinks: false,
                    html: "<script type=module src=/a.js></script><script type=module src=b.js></script>",
                    load: async ({ pathname }) => {
                        if (pathname === last) await setTimeout(20);
                        return new Response(files[pathname] ?? "", {
                            headers: { "content-type": "text/javascript" },
                        });
                    },
                });
                return html;
            });
            const [first, second] = await Promise.all(pages);

            expect(first).toContain("d.js");
            expect(first).toBe(second);
        },
    );

    it("come from wherever the caller has them", async () => {
        expect.hasAssertions();

        const { failures, html } = await inline("app://a/", {
            html: "<script type=module src=b.js></script>",
            load: ({ pathname }) =>
                new Response(pathname === "/b.js" ? "import './c.js'" : "1", {
                    // Two headers, as `fetch` has them.
                    headers: {
                        "content-type":
                            "text/plain;charset=utf-8, text/javascript",
                    },
                }),
        });

        expect(failures).toStrictEqual([]);
        expect(html).toContain('"app://a/c.js":"data:text/javascript,1"');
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

    it("have the import map before a classic script that imports one", async () => {
        expect.hasAssertions();

        const module = "<script type=module src=a.js></script>";
        const files = scripts(["a.js", "1"], ["classic.js", "import (name)"]);
        const map =
            '<script type="importmap">{"imports":{"http://site/a.js":"data:text/javascript,1"}}</script>';
        const script =
            '<script type=module>import "http://site/a.js";</script>';
        const { html } = await run(
            `<script src=script.js></script><script src=classic.js></script><script src=classic.js></script>${module}`,
            files,
        );
        const template = await run(
            `<template><script src=classic.js></script></template>${module}`,
            files,
        );

        const classic = "<script>import (name)</script>";

        expect(html).toBe(
            `<script>alert(1);</script>${map}${classic}${classic}${script}`,
        );
        expect(template.html).toBe(
            `<template>${classic}</template>${map}${script}`,
        );
    });

    it("have the import map before any classic script that may import", async () => {
        expect.hasAssertions();

        const files = scripts(["a.js", "1"]);
        const module = "<script type=module src=a.js></script>";
        const map =
            '<script type="importmap">{"imports":{"http://site/a.js":"data:text/javascript,1"}}</script>';
        const last = '<script type=module>import "http://site/a.js";</script>';

        for (const [code, imports] of [
            ["import /* A comment. */ (name)", true],
            // The lexer takes this for the start of a regular expression.
            ["yield / 2; import /* A comment. */ (name)", true],
            ["yield / 2; Array.from(name)", false],
            ["// import(name)", false],
            ['"import(name)"', false],
            ["api.import(name)", false],
            ["import(name); export {};", false],
        ] as const) {
            // oxlint-disable-next-line no-await-in-loop -- Each has its own site.
            const { html } = await run(`<script src=b.js></script>${module}`, {
                ...files,
                ...scripts(["b.js", code]),
            });
            const script = `<script>${code}</script>`;

            expect(html).toBe((imports ? map + script : script + map) + last);
        }
    });

    it("have the import map before any script after which Firefox ignores one", async () => {
        expect.hasAssertions();

        for (const script of [
            "<script type=module>1</script>",
            "<script>import(name)</script>",
        ]) {
            // oxlint-disable-next-line no-await-in-loop -- Each has its own site.
            const { html } = await run(
                `${script}<script type=module src=a.js></script>`,
                scripts(["a.js", "1"]),
            );

            expect(html).toMatch(/^<script type="importmap">/u);
        }
    });

    it("do not need the import map before a script that waits for the page", async () => {
        expect.hasAssertions();

        const { html } = await run(
            "<script defer src=b.js></script><script type=module src=a.js></script>",
            scripts(["a.js", "1"], ["b.js", "import(name)"]),
        );

        expect(html).toMatch(/^<script defer [^]*<script type="importmap">/u);
    });

    it("have the import map before a shadow root with a classic script that imports", async () => {
        expect.hasAssertions();

        const { html } = await run(
            "<div><template shadowrootmode=open><p><script src=b.js></script></template></div><script type=module src=a.js></script>",
            scripts(["a.js", "1"], ["b.js", "import(name)"]),
        );

        expect(html).toMatch(
            /^<div><script type="importmap" [^]*<\/script><template shadowrootmode=open><p><script>import\(name\)<\/script><\/template><\/div><script type=module>/u,
        );
    });

    it("are not looked for in a script that cannot run", async () => {
        expect.hasAssertions();

        const page = "<script>import './a.js'</script>";
        const { html, requests } = await run(page);

        expect(html).toBe(page);
        expect(requests).toStrictEqual([]);
    });

    it("only get full addresses if scripts are not inlined", async () => {
        expect.hasAssertions();

        const { html } = await run(
            '<script type=importmap>{"imports":{"a":"/a.js"}}</script><script type=module>import "a"; import.meta.url</script><script type=module src=b.js></script>',
            {},
            { absoluteLinks: true, kinds: [] },
        );

        expect(html).toBe(
            '<script type="importmap">{"imports":{"a":"http://site/a.js"}}</script><script type=module>import.meta.url="http://site/";import "http://site/a.js"; import.meta.url</script><script type=module src="http://site/b.js"></script>',
        );
    });

    it("do not name the directories of a file", async () => {
        expect.hasAssertions();

        const { html } = await inline("file:///secret/page.html", {
            html: '<script type=importmap>{"imports":{"b":"./js/b.js","c/":"./.c/"}}</script><script type=module src=js/a.js></script>',
            load: () =>
                new Response('import "../../c.js"; import.meta.url', {
                    headers: { "content-type": "text/javascript" },
                }),
        });

        expect(html).not.toContain("secret");
        expect(html).toContain(
            '"inline:./js/a.js":"data:text/javascript,import.meta.url=new globalThis.URL(%22js/a.js%22,globalThis.document.baseURI).href;import %22inline:../c.js%22; import.meta.url"',
        );
        expect(html).toContain('"b":"./js/b.js","c/":"./.c/",');
    });

    it("have the same name in every script of a file", async () => {
        expect.hasAssertions();

        const { html } = await inline("file:///secret/page.html", {
            html: "<script type=module src=a.js></script><script src=b.js></script>",
            load: ({ pathname }) =>
                pathname === "/secret/missing.js"
                    ? new Response("", { status: 404 })
                    : new Response('import("./missing.js"); import("./a.js")', {
                          headers: { "content-type": "text/javascript" },
                      }),
        });

        const script = 'import("inline:./missing.js"); import("inline:./a.js")';

        expect(html).toBe(
            `<script type="importmap">{"imports":{"inline:./a.js":"data:text/javascript,${script.replaceAll('"', "%22")}","inline:./missing.js":"./missing.js"}}</script><script type=module>import "inline:./a.js";</script><script>${script}</script>`,
        );
    });

    it("are found by a script of a file that becomes an address", async () => {
        expect.hasAssertions();

        const { html } = await inline("file:///page.html", {
            html: "<script defer src=a.js></script>",
            load: () => new Response('import("./b.js")'),
        });

        expect(html).toBe(
            '<script defer src="data:text/javascript,import(new globalThis.URL(%22./b.js%22,globalThis.document.baseURI).href)"></script>',
        );
    });

    it("are found by a script of a file that comes before them", async () => {
        expect.hasAssertions();

        const { html } = await inline("file:///page.html", {
            html: "<script defer src=a.js></script><script type=module src=b.js></script>",
            load: () => new Response(Buffer.from('import("./b.js")')),
        });
        const code = "data:text/javascript,import(%22inline:./b.js%22)";

        expect(html).toBe(
            `<script type="importmap">{"imports":{"inline:./b.js":"${code}"}}</script><script defer src="${code}"></script><script type=module>import "inline:./b.js";</script>`,
        );
    });
});
