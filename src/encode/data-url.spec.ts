import { describe, expect, it } from "vitest";

import { textToDataUrl, toDataUrl } from "./data-url.js";

/**
 * Read an address the way a browser does.
 *
 * @param url - The address.
 * @returns The type and the bytes.
 */
async function read(url: string): Promise<[string | null, Uint8Array]> {
    const response = await fetch(url);
    return [
        response.headers.get("content-type"),
        new Uint8Array(await response.arrayBuffer()),
    ];
}

describe("toDataUrl", () => {
    it("uses the shorter encoding", () => {
        expect(toDataUrl("image/svg+xml", Buffer.from("<svg id='a'/>"))).toBe(
            "data:image/svg+xml,<svg id='a'/>",
        );
        expect(toDataUrl("text/plain", '"""""""')).toBe(
            "data:text/plain;base64,IiIiIiIiIg==",
        );
        expect(toDataUrl("image/gif", Buffer.from([255, 0]))).toBe(
            "data:image/gif;base64,/wA=",
        );
    });

    it("keeps every byte", async () => {
        expect.hasAssertions();

        const long = "a".repeat(1000);
        const bodies = [
            Uint8Array.from({ length: 256 }, (_, index) => index),
            Buffer.from(
                `${long}${Array.from({ length: 128 }, (_, index) => String.fromCodePoint(index)).join("")}\u00E9\uFEFF\u{1F600}%41 `,
            ),
            Buffer.from(`\uFEFF ${long}`),
        ];
        const results = await Promise.all(
            bodies.map((body) => read(toDataUrl("image/png", body))),
        );

        expect(results).toStrictEqual(
            bodies.map((body) => ["image/png", new Uint8Array(body)]),
        );
    });
});

describe("textToDataUrl", () => {
    it("names the charset where it matters", () => {
        expect(textToDataUrl("text/css", "a")).toBe("data:text/css,a");
        expect(textToDataUrl("text/css", "\u00E9")).toBe(
            "data:text/css;charset=utf-8,\u00E9",
        );
    });
});
