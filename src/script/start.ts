import { Script } from "node:vm";

import { printAddress } from "./address.js";

/**
 * Tell if a classic script has no syntax errors. Nothing in it runs.
 *
 * @param code - The script.
 * @returns Whether it could run.
 */
function canParse(code: string): boolean {
    try {
        return Boolean(new Script(code));
    } catch {
        return false;
    }
}

/**
 * Tell if a script turns strict mode on. There, `with` is a syntax error.
 *
 * @param code - The script.
 * @returns Whether it does.
 */
function isStrict(code: string): boolean {
    return !canParse(`${code}\n;with({});`) && canParse(code);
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
