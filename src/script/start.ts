/** What a script can have at its start: strings, and what may be around them. */
const TOKEN =
    /"[^\n\r"\\]*(?:\\(?:\r\n|[^])[^\n\r"\\]*)*?"|'[^\n\r'\\]*(?:\\(?:\r\n|[^])[^\n\r'\\]*)*?'|;|\s+|\/\/.*|\/\*[^]*?\*\/|^#!.*/guy;

/** What makes a string before it part of a longer expression. */
const OPERATOR =
    /[%&(*,./<=>?[^`|]|!=|\+(?!\+)|-(?!-)|in(?:stanceof)?(?![\w$])/uy;

/**
 * Tell if a script turns strict mode on: `"use strict"` is among the strings
 * it starts with, and not part of a longer expression.
 *
 * @param code - The script.
 * @returns Whether it does.
 */
function isStrict(code: string): boolean {
    let string: string | undefined;
    let end = 0;
    for (const { 0: token, index } of code.matchAll(TOKEN)) {
        if (/^["';]/u.test(token)) {
            if (string === "use strict") return true;
            // An empty statement ends the strings.
            if (token === ";" && string === undefined) return false;
            string = token === ";" ? undefined : token.slice(1, -1);
        }
        end = index + token.length;
    }
    OPERATOR.lastIndex = end;
    return string === "use strict" && !OPERATOR.test(code);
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
