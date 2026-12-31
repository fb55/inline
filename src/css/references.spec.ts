import { describe, expect, it } from "vitest";

import { findReferences } from "./references.js";

/**
 * Show what a stylesheet loads, one line for each address.
 *
 * @param css - The stylesheet.
 * @param isDeclarations - Whether it is a `style` attribute.
 * @returns The lines.
 */
function read(css: string, isDeclarations = false): string[] {
    return findReferences(css, isDeclarations).map(
        ({ address, end, isFallback, isSpare, kind, start }) =>
            `${isSpare ? "spare " : ""}${isFallback ? "fallback " : ""}${kind} ${address} | ${css.slice(start, end)}`,
    );
}

describe("references of a stylesheet", () => {
    it("finds addresses in every notation", () => {
        expect(
            read(
                String.raw`a{b:url(1.png);c:URL( "2.png" );d:url( '3.png');e:\75 rl(4\.p\6e g);f:url(5.png)url(6.png)}`,
            ),
        ).toStrictEqual([
            "image 1.png | url(1.png)",
            'image 2.png | "2.png"',
            "image 3.png | '3.png'",
            String.raw`image 4.png | \75 rl(4\.p\6e g)`,
            "image 5.png | url(5.png)",
            "image 6.png | url(6.png)",
        ]);
        expect(read("b:url(a.png", true)).toStrictEqual([
            "image a.png | url(a.png",
        ]);
        expect(read('a{b:url("a\\\nb.png"')).toStrictEqual([
            'image ab.png | "a\\\nb.png"',
        ]);
    });

    it("skips what is no address", () => {
        expect(
            read(
                `/* url(a) */ a[b="url(a)"]{b:"url(a)";c:my-url(a);d:10url(a);e:url(a b);f:url(#a);g:url();h:url(a"b);i:url("a
);j:counter(url)} @namespace url(a); @supports (b:url(a)){} @media url(a){} b{c:url(real)}`,
            ),
        ).toStrictEqual(["image real | url(real)"]);
    });

    it("finds imports before other rules", () => {
        expect(
            read(
                `<!-- @charset "utf-8";@layer a,b;@import "1";@IMPORT url(2) layer(a) supports(b:url(x)) screen;@import/**/url("3");@media print{@import "x";}@import "y";`,
            ),
        ).toStrictEqual(['style 1 | "1"', "style 2 | url(2)", 'style 3 | "3"']);
        expect(
            read(
                '@namespace;@x;@import "1";@namespace a "b";@import "2";c{d:url(3)}',
            ),
        ).toStrictEqual(['style 1 | "1"', "image 3 | url(3)"]);
        expect(read('@import "x";b:url(1)', true)).toStrictEqual([
            "image 1 | url(1)",
        ]);
    });

    it("reads strings in image sets as addresses, but not types", () => {
        expect(
            read(
                `a{b:image-set("1" 1x type("image/avif"),url(2) 2x);c:-webkit-image-set("3" 1x);d:image("4")}`,
            ),
        ).toStrictEqual(['image 1 | "1"', "image 2 | url(2)", 'image 3 | "3"']);
    });

    it("tells which fonts nobody needs", () => {
        expect(
            read(
                `@font-face{src:url(1.eot);src:url(2.eot?#iefix)format("embedded-opentype"),url(3)format("woff2")tech(color-COLRv1),url( "4" )format(woff2),url(5)format("woff"),url(6.svg#a)format("svg");font-family:a}@font-face{src:url(9?a=.svg)}
@media print{@font-face{src:local(a),url("7.ttf")}}a{b:url(8.svg)}`,
            ),
        ).toStrictEqual([
            "spare font 1.eot | url(1.eot)",
            "spare font 2.eot?#iefix | url(2.eot?#iefix)",
            "font 3 | url(3)",
            'font 4 | "4"',
            "fallback font 5 | url(5)",
            "spare fallback font 6.svg#a | url(6.svg#a)",
            "font 9?a=.svg | url(9?a=.svg)",
            'font 7.ttf | "7.ttf"',
            "image 8.svg | url(8.svg)",
        ]);
    });

    it("keeps the fonts after one with a format it cannot read", () => {
        expect(
            read(
                '@font-face{src:url(1)/**/format("embedded-opentype"),url(2)format("woff2"),url(3)}',
            ),
        ).toStrictEqual([
            "font 1 | url(1)",
            "font 2 | url(2)",
            "fallback font 3 | url(3)",
        ]);
    });

    it("counts positions as strings do", () => {
        expect(
            read(
                "a{b:'\u{1F600}\0';\r\nc:url(\u{1F600}.png)}/* \u{1F600} */d{e:url(1)}",
            ),
        ).toStrictEqual([
            "image \u{1F600}.png | url(\u{1F600}.png)",
            "image 1 | url(1)",
        ]);
    });
});
