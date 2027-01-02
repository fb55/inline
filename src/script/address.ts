/**
 * Write an address into a classic script of the page. Its own `URL` or
 * `globalThis` can't get in the way.
 *
 * @param link - The address, as a link in the page has it.
 * @returns An expression for the full address.
 */
export function printAddress(link: string): string {
    const string = JSON.stringify(link);
    return URL.canParse(link)
        ? string
        : `new this.URL(${string},this.document.baseURI).href`;
}
