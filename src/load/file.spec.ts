import { describe, expect, it } from "vitest";

import { loadFile } from "./file.js";

describe("a file", () => {
    it("is not read once the caller has aborted", async () => {
        expect.hasAssertions();

        const signal = AbortSignal.abort(new Error("Enough"));
        const file = loadFile(new URL(import.meta.url), {
            maxSize: 1e6,
            signal,
        });

        await expect(file).rejects.toThrow("Enough");
    });
});
