import process, { argv, stdout } from "node:process";

import { describe, expect, it, onTestFinished, vi } from "vitest";

describe("the program", () => {
    it("ends quietly if its reader stops early", async () => {
        expect.hasAssertions();

        const { exitCode } = process;
        onTestFinished(() => {
            process.exitCode = exitCode;
        });
        vi.spyOn(argv, "slice").mockReturnValue(["--help"]);
        const write = vi.spyOn(stdout, "write").mockReturnValue(true);
        await import("./bin.js");
        const closed = Object.assign(new Error("closed"), { code: "EPIPE" });
        const full = Object.assign(new Error("full"), { code: "ENOSPC" });

        expect(write).toHaveBeenCalledWith(expect.stringMatching(/^Usage/u));
        expect(() => stdout.emit("error", closed)).not.toThrow();
        expect(() => stdout.emit("error", full)).toThrow("full");
    });
});
