import { Script } from "node:vm";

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
