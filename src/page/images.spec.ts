import { describe, expect, it } from "vitest";

import { run } from "../test/run.js";
import type { SiteFile } from "../test/site.js";

const images = {
    "a.png": ["image/png", "A"],
    "b.png": ["image/png", "B b,"],
    "c.png": ["image/png", "C"],
} satisfies Record<string, SiteFile>;

describe("images", () => {
    it("inlines the largest image of a srcset", async () => {
        expect.hasAssertions();

        const result = await run(
            '<img src=a.png srcset="b.png 2x"><img src=a.png srcset="a.png 100w, c.png 200w" sizes=50vw><img src=a.png srcset=""><img src=c.png srcset="a.png .5x">',
            images,
        );

        expect(result.html).toBe(
            '<img srcset="data:image/png,B%20b%2C 2x"><img src=a.png srcset="data:image/png,C 200w" sizes=50vw><img srcset="data:image/png,A"><img srcset="data:image/png,C">',
        );
        expect(result.requests.toSorted()).toStrictEqual([
            "a.png",
            "b.png",
            "c.png",
        ]);
    });

    it("counts an image that is in the page already", async () => {
        expect.hasAssertions();

        const html = '<img src=a.png srcset="data:image/png,B 2x">';
        const largest = await run(html, images);
        const off = await run(html, images, { kinds: ["style"] });

        expect(largest.html).toBe('<img srcset="data:image/png,B 2x">');
        expect(largest.requests).toStrictEqual([]);
        expect(off.html).toBe(html);
    });

    it("inlines all images of a srcset", async () => {
        expect.hasAssertions();

        const result = await run(
            '<img src=a.png srcset="b.png 2x, /missing.png 3x, gone.png 4x"><img srcset="missing.png">',
            images,
            { srcset: "all" },
        );

        expect(result.html).toBe(
            '<img srcset="data:image/png,B%20b%2C 2x, /missing.png 3x, gone.png 4x, data:image/png,A"><img srcset="missing.png">',
        );
        expect(result.failures).toHaveLength(2);
    });

    it("stops at the source that every browser shows", async () => {
        expect.hasAssertions();

        const result = await run(
            '<picture><source media="(width < 9px)" srcset=a.png><source type=image/jxl srcset=b.png><source type=image/avif srcset=c.png><source srcset=x.png><img src=y.png></picture><img src=a.png><source srcset=x.png><picture><source srcset=c.png><a><source srcset=x.png><img src=a.png></a><script></script><img src=y.png></picture>',
            images,
        );

        expect(result.html).toBe(
            '<picture><source media="(width < 9px)" srcset="data:image/png,A"><source type=image/jxl srcset="data:image/png,B%20b%2C"><source type=image/avif srcset="data:image/png,C"><source srcset=x.png><img src=y.png></picture><img src="data:image/png,A"><source srcset=x.png><picture><source srcset="data:image/png,C"><a><source srcset=x.png><img src="data:image/png,A"></a><script></script><img src=y.png></picture>',
        );
        expect(result.failures).toStrictEqual([]);
    });

    it("keeps a <picture> apart from a <template> in it", async () => {
        expect.hasAssertions();

        const result = await run(
            "<picture><template><source srcset=a.png><picture><source srcset=b.png><img src=y.png></picture></template><source srcset=c.png><img src=y.png></picture>",
            images,
        );

        expect(result.html).toBe(
            '<picture><template><source srcset=a.png><picture><source srcset="data:image/png,B%20b%2C"><img src=y.png></picture></template><source srcset="data:image/png,C"><img src=y.png></picture>',
        );
    });

    it("inlines icons, posters, buttons and backgrounds", async () => {
        expect.hasAssertions();

        const result = await run(
            '<link rel="Shortcut Icon" href=a.png><link rel="x\napple-touch-icon" href=a.png><link rel=next href=a.png><body background=a.png><video poster=a.png src=x.mp4><source src=x.webm></video><input type=IMAGE src=a.png><input src=a.png>',
            images,
        );

        const url = '"data:image/png,A"';

        expect(result.html).toBe(
            `<link rel="Shortcut Icon" href=${url}><link rel="x\napple-touch-icon" href=${url}><link rel=next href=a.png><body background=${url}><video poster=${url} src=x.mp4><source src=x.webm></video><input type=IMAGE src=${url}><input src=a.png>`,
        );
        expect(result.requests).toStrictEqual(["a.png"]);
    });

    it("inlines images inside SVG images", async () => {
        expect.hasAssertions();

        const result = await run(
            '<svg><image href=a.png xlink:href=x.png /><image xlink:href="a.png"/><feImage href=#id /><feImage href=a.png /></svg>',
            images,
        );

        expect(result.html).toBe(
            '<svg><image href="data:image/png,A" xlink:href=x.png /><image xlink:href="data:image/png,A"/><feImage href=#id /><feImage href="data:image/png,A" /></svg>',
        );
    });

    it("finds a part of an image that is the base", async () => {
        expect.hasAssertions();

        const result = await run(
            "<img src=#a><base href=a.svg><img src=#a><img src=#><img src=' '><svg><feImage href=#a /></svg>",
            { "a.svg": ["image/svg+xml", "<svg/>"] },
        );

        expect(result.html).toBe(
            '<img src=#a><base href=a.svg><img src="data:image/svg+xml,<svg/>#a"><img src=#><img src=\' \'><svg><feImage href=#a /></svg>',
        );
        expect(result.requests).toStrictEqual(["a.svg"]);
    });

    it("leaves playlists, which name other files", async () => {
        expect.hasAssertions();

        const html =
            "<video src=a.m3u8></video><audio src=b.m3u></audio><audio src=radio></audio>";
        const result = await run(
            html,
            {
                "a.m3u8": ["application/octet-stream", "a.ts"],
                "b.m3u": ["", "b.mp3"],
                radio: ["audio/x-mpegurl", "b.mp3"],
            },
            { kinds: ["media"] },
        );

        expect(result.html).toBe(html);
        expect(result.failures).toHaveLength(3);
    });

    it("inlines audio and video if asked", async () => {
        expect.hasAssertions();

        const result = await run(
            "<video><source src=recording#t=5><track src=a.vtt></video><audio src=call></audio><audio src=a.mp3></audio>",
            {
                "a.mp3": ["", "MP3"],
                "a.vtt": ["", "WEBVTT"],
                // As `MediaRecorder` names them.
                call: ['audio/mp4; codecs="mp4a.40.2, ac-3"', "CALL"],
                recording: ["video/webm;codecs=vp8,opus", "WEBM"],
            },
            { kinds: ["media"] },
        );

        expect(result.html).toBe(
            '<video><source src="data:video/webm,WEBM#t=5"><track src="data:text/vtt,WEBVTT"></video><audio src="data:audio/mp4,CALL"></audio><audio src="data:audio/mpeg,MP3"></audio>',
        );
    });
});
