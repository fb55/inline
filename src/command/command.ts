import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { type ParseArgsConfig, parseArgs } from "node:util";

import { inline } from "../inline.js";
import type { PageOptions, ResourceKind } from "../options.js";

const USAGE = `Usage: inline [options] <address or file>

Writes a web page as one HTML file, with everything it loads inside.

  -o, --output <file>  Write to a file instead of the standard output
  -k, --kinds <list>   What to inline, of font,image,media,script,style
                       (default: all but media)
      --all-sizes      Keep every image of a srcset, not just the largest
      --absolute-links Use full addresses for links, also if the page is a file
      --keep-policies  Keep content security policies, also if they block what
                       is inside
      --strict         Fail if something cannot be loaded
  -h, --help           Show this
`;

const options = {
    "absolute-links": { type: "boolean" },
    "all-sizes": { type: "boolean" },
    help: { short: "h", type: "boolean" },
    "keep-policies": { type: "boolean" },
    kinds: { short: "k", type: "string" },
    output: { short: "o", type: "string" },
    strict: { type: "boolean" },
} as const satisfies ParseArgsConfig["options"];

/** What the command prints, and how it ends. */
export interface CommandResult {
    stdout: string;
    stderr: string;
    exitCode: number;
}

/**
 * Tell if a word is a kind of resource.
 *
 * @param word - The word.
 * @returns Whether it is.
 */
function isKind(word: string): word is ResourceKind {
    return ["font", "image", "media", "script", "style"].includes(word);
}

/**
 * Read the `--kinds` option.
 *
 * @param list - The kinds, with commas between them.
 * @returns The kinds.
 */
function readKinds(list: string): ResourceKind[] {
    return list
        .split(",")
        .filter((word) => word !== "")
        .map((word) => {
            if (!isKind(word)) throw new Error(`Unknown kind: ${word}`);
            return word;
        });
}

/**
 * Find the page.
 *
 * @param page - An address, or the path of a file.
 * @returns The address.
 */
function readAddress(page: string): URL {
    const address = URL.parse(page);
    return address && ["file:", "http:", "https:"].includes(address.protocol)
        ? address
        : pathToFileURL(page);
}

/**
 * Do what the command line says.
 *
 * @param args - The arguments.
 * @returns What to print.
 */
async function run(args: string[]): Promise<CommandResult> {
    const { positionals, values } = parseArgs({
        allowPositionals: true,
        args,
        options,
    });
    if (values.help === true) {
        return { exitCode: 0, stderr: "", stdout: USAGE };
    }
    const page = positionals.at(0);
    if (page === undefined || positionals.length > 1) {
        return { exitCode: 1, stderr: USAGE, stdout: "" };
    }
    const pageOptions: PageOptions = {
        ...(values["absolute-links"] === true && { absoluteLinks: true }),
        ...(values["all-sizes"] === true && { srcset: "all" }),
        ...(values["keep-policies"] === true && { keepPolicies: true }),
        ...(values.kinds !== undefined && { kinds: readKinds(values.kinds) }),
        ...(values.strict === true && { strict: true }),
    };
    const { failures, html, removedPolicies } = await inline(
        readAddress(page),
        pageOptions,
    );
    if (values.output !== undefined) await writeFile(values.output, html);
    return {
        exitCode: 0,
        stderr: [
            ...failures.map(
                ({ address, error }) => `${address}: ${error.message}\n`,
            ),
            // A policy can have several lines.
            ...removedPolicies.map(
                (policy) =>
                    `Removed a content security policy: ${JSON.stringify(policy)}\n`,
            ),
        ].join(""),
        stdout: values.output === undefined ? html : "",
    };
}

/**
 * Run the command.
 *
 * @param args - The arguments.
 * @returns What to print, also if something went wrong.
 */
export async function runCommand(args: string[]): Promise<CommandResult> {
    try {
        return await run(args);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { exitCode: 1, stderr: `inline: ${message}\n`, stdout: "" };
    }
}
