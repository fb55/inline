import process, { stdout } from "node:process";

import { describe, expect, it, vi } from "vitest";

describe("the program", () => {
    it("ends quietly if its reader stops early", async () => {
        expect.hasAssertions();

        vi.spyOn(process, "argv", "get").mockReturnValue(["", "", "--help"]);
        vi.spyOn(stdout, "write").mockReturnValue(true);
        await import("./bin.js");
        const closed = Object.assign(new Error("closed"), { code: "EPIPE" });
        const full = Object.assign(new Error("full"), { code: "ENOSPC" });

        expect(() => stdout.emit("error", closed)).not.toThrow();
        expect(() => stdout.emit("error", full)).toThrow("full");
    });
});
