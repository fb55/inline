/**
 * Write an address into a script of the page, which may have its own `URL`.
 *
 * @param link - The address, as a link in the page has it.
 * @param root - What the global names are part of. In a module, there is no
 *   `this`, but it may have its own `document` too.
 * @returns An expression for the full address.
 */
export function printAddress(
    link: string,
    root: "globalThis" | "this",
): string {
    const string = JSON.stringify(link);
    return URL.canParse(link)
        ? string
        : `new ${root}.URL(${string},${root}.document.baseURI).href`;
}
