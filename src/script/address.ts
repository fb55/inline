/**
 * Write an address into a script of the page.
 *
 * @param link - The address, as a link in the page has it.
 * @returns An expression for the full address.
 */
export function printAddress(link: string): string {
    const string = JSON.stringify(link);
    return URL.canParse(link)
        ? string
        : `new URL(${string},document.baseURI).href`;
}
