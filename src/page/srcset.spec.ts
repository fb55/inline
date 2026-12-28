import { describe, expect, it } from "vitest";

import { findLargest, parseSrcset, printSrcset } from "./srcset.js";

describe("parseSrcset", () => {
    it("reads images as browsers do", () => {
        expect(
            parseSrcset(
                " ,a,b.png 2x,c.png,, d.png 640w 480h ,e.png\n1.5e0x , f.png",
            ),
        ).toStrictEqual([
            { address: "a,b.png", density: 2 },
            { address: "c.png", density: 1 },
            { address: "d.png", width: 640 },
            { address: "e.png", density: 1.5 },
            { address: "f.png", density: 1 },
        ]);
    });

    it("finds nothing after a comma at the end", () => {
        expect(parseSrcset("b.png 0.5x, ,")).toStrictEqual([
            { address: "b.png", density: 0.5 },
        ]);
    });

    it("skips images with wrong descriptors", () => {
        expect(
            parseSrcset(
                "a 1x 2x, b 1w 1x, c 1h, d 0w, e -1x, f 1.5w, g 1q, h (1x, 2x), j 1e999x, i 1x",
            ),
        ).toStrictEqual([{ address: "i", density: 1 }]);
    });
});

describe("findLargest", () => {
    it("takes the first of the widest or densest images", () => {
        const sets = ["a, b 3x, c 3x, d 2x", "a 5w, b 9w, c 9w", "a 0x", ""];

        expect(
            sets.map((set) => findLargest(parseSrcset(set))?.address),
        ).toStrictEqual(["b", "b", "a", undefined]);
    });
});

describe("printSrcset", () => {
    it("escapes what would end an address", () => {
        expect(
            printSrcset([
                { address: "\n data:,a b,\n c,, ", density: 1 },
                { address: "\u00A0a", density: 2 },
                { address: "b", width: 5 },
            ]),
        ).toBe("data:,a%20b,%20c%2C%2C, \u00A0a 2x, b 5w");
    });
});
