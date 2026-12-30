import { printAddress } from "./address.js";

/** What can come before the end of the strings that a script starts with. */
const TOKEN =
    /(?<strict>(?:"use strict"|'use strict')(?!\s*(?:[%&(*,.<=>?[^`|]|\+(?!\+)|-(?!-))))|(?:"[^\n\r"\\]*"|'[^\n\r'\\]*')(?:\s*;)?|\s+|\/\/.*|\/\*[^]*?\*\/|^#!.*/guy;

/**
 * Tell if a script turns strict mode on: `"use strict"` is among the strings
 * it starts with.
 *
 * @param code - The script.
 * @returns Whether it does.
 */
function isStrict(code: string): boolean {
    for (const { groups } of code.matchAll(TOKEN)) {
        if (groups?.["strict"] !== undefined) return true;
    }
    return false;
}

/**
 * Add a statement before all others of a script.
 *
 * @param code - The script.
 * @param statement - The statement, with its semicolon.
 * @returns The script. A `#!` line stays first, and strict mode stays on.
 */
export function addStart(code: string, statement: string): string {
    const directive = isStrict(code) ? '"use strict";' : "";
    return code.replace(
        /^(?:#!.*\s)?/u,
        (line) => line + directive + statement,
    );
}

/**
 * Keep the address in `document.currentScript.src`, which scripts use to find
 * their files. Bundles of webpack stop without it.
 *
 * @param code - The script.
 * @param link - Its address, as a link in the page has it.
 * @returns The script.
 */
export function keepAddress(code: string, link: string): string {
    if (!/\bcurrentScript\b/u.test(code)) return code;
    return addStart(
        code,
        `document.currentScript&&this.Object.defineProperty(document.currentScript,"src",{value:${printAddress(link, "this")}});`,
    );
}
