import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { files } from "../test/run.js";
import { serve } from "../test/site.js";
import { runCommand } from "./command.js";

describe("the command", () => {
    it("writes a page and lists what is missing", async () => {
        expect.hasAssertions();

        const { base } = await serve({
            ...files,
            page: ["text/html", "<img src=image.png><img src=missing.png>"],
        });

        await expect(runCommand([`${base}page`])).resolves.toStrictEqual({
            exitCode: 0,
            stderr: `${base}missing.png: The server answered 404 (Not Found)\n`,
            stdout: `<meta charset="utf-8"><img src="data:image/png,PNG"><img src="${base}missing.png">`,
        });
        await expect(
            runCommand(["--strict", `${base}page`]),
        ).resolves.toStrictEqual({
            exitCode: 1,
            stderr: `inline: Cannot inline ${base}missing.png: The server answered 404 (Not Found)\n`,
            stdout: "",
        });
    });

    it("lists the policies it removes, or keeps them", async () => {
        expect.hasAssertions();

        const policy =
            "<meta http-equiv=Content-Security-Policy content=\"img-src 'self';\nfont-src a\">";
        const { base } = await serve({
            ...files,
            page: ["text/html", `${policy}<img src=image.png>`],
        });

        await expect(runCommand([`${base}page`])).resolves.toStrictEqual({
            exitCode: 0,
            stderr: `Removed a content security policy: "img-src 'self';\\nfont-src a"\n`,
            stdout: '<meta charset="utf-8"><img src="data:image/png,PNG">',
        });
        await expect(
            runCommand(["--keep-policies", `${base}page`]),
        ).resolves.toStrictEqual({
            exitCode: 0,
            stderr: "",
            stdout: `<meta charset="utf-8">${policy}<img src="data:image/png,PNG">`,
        });
    });

    it("reads and writes files", async () => {
        expect.hasAssertions();

        const directory = await mkdtemp(join(tmpdir(), "inline-"));
        onTestFinished(() => rm(directory, { recursive: true }));
        const page = join(directory, "a b.html");
        const output = join(directory, "out.html");
        await writeFile(page, "<script src=a.js></script><img src=a.png>");
        await writeFile(join(directory, "a.js"), "1");

        await expect(
            runCommand([page, "-o", output, "--kinds", "script"]),
        ).resolves.toStrictEqual({ exitCode: 0, stderr: "", stdout: "" });
        await expect(readFile(output, "utf-8")).resolves.toBe(
            '<meta charset="utf-8"><script>1</script><img src=a.png>',
        );

        // The image is missing, so what is there stays.
        await writeFile(output, "Before");

        await expect(
            runCommand([page, "-o", output, "--strict"]),
        ).resolves.toMatchObject({ exitCode: 1 });
        await expect(readFile(output, "utf-8")).resolves.toBe("Before");
    });

    it("explains itself", async () => {
        expect.hasAssertions();

        const help = await runCommand(["-h"]);

        expect(help.exitCode).toBe(0);
        expect(help.stdout).toContain("Usage: inline");

        const nothing = await runCommand([]);

        expect(nothing.exitCode).toBe(1);
        expect(nothing.stderr).toBe(help.stdout);

        await expect(runCommand(["-k", "x", "y"])).resolves.toStrictEqual({
            exitCode: 1,
            stderr: "inline: Unknown kind: x\n",
            stdout: "",
        });
    });
});
