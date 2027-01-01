import type { Page } from "./page.js";
import { parseSrcset, printSrcset } from "./srcset.js";
import type { Tag } from "./tag.js";

/** The attributes with addresses, by element. */
const LINKS: ReadonlyMap<string, readonly string[]> = new Map([
    ["a", ["href", "ping"]],
    ["area", ["href", "ping"]],
    ["audio", ["src"]],
    ["blockquote", ["cite"]],
    ["body", ["background"]],
    ["button", ["formaction"]],
    ["del", ["cite"]],
    ["embed", ["src"]],
    ["form", ["action"]],
    ["frame", ["src"]],
    ["iframe", ["src"]],
    ["img", ["src", "srcset"]],
    ["input", ["src", "formaction"]],
    ["ins", ["cite"]],
    ["link", ["href", "imagesrcset"]],
    ["meta", ["content"]],
    ["object", ["data"]],
    ["q", ["cite"]],
    ["script", ["src"]],
    ["source", ["src", "srcset"]],
    ["table", ["background"]],
    ["tbody", ["background"]],
    ["td", ["background"]],
    ["tfoot", ["background"]],
    ["th", ["background"]],
    ["thead", ["background"]],
    ["tr", ["background"]],
    ["track", ["src"]],
    ["video", ["src", "poster"]],
]);

/** The same for all elements in SVG images. */
const FOREIGN_LINKS = ["href", "xlink:href"];

/** The seconds and the address of a `<meta http-equiv="refresh">`. */
const REFRESH =
    /^(?<start>\s*[\d.]+(?:\s*[;,]|\s)\s*(?:url\s*=\s*)?)(?:"(?<double>[^"]+)|'(?<single>[^']+)|(?<bare>(?!url\s*=)[^"'\s].*))/isu;

/**
 * Change the addresses in the value of an attribute.
 *
 * @param name - The name of the attribute.
 * @param value - The value.
 * @param move - Returns the new address, or `undefined` to keep one.
 * @returns The new value, or `undefined` if nothing changes.
 */
function changeValue(
    name: string,
    value: string,
    move: (address: string) => string | undefined,
): string | undefined {
    if (name.endsWith("srcset")) {
        const candidates = parseSrcset(value);
        const moved = candidates.map(({ address }) => move(address));
        if (moved.every((address) => address === undefined)) return undefined;
        return printSrcset(
            candidates.map(({ address, density, width }, index) => ({
                address: moved[index] ?? address,
                density,
                width,
            })),
        );
    }
    if (name === "ping") {
        return value.replaceAll(/\S+/gu, (address) => move(address) ?? address);
    }
    if (name === "content") {
        const groups: Partial<Record<string, string>> =
            REFRESH.exec(value)?.groups ?? {};
        const address = groups["double"] ?? groups["single"] ?? groups["bare"];
        const moved = address === undefined ? undefined : move(address);
        // The rest of the value is the address, so it needs no quotes.
        return moved === undefined ? undefined : `${groups["start"]}${moved}`;
    }
    return move(value);
}

/**
 * Tell if an attribute has an address that depends on where the page is.
 *
 * @param tag - The tag.
 * @param name - The name of the attribute.
 * @param value - The value.
 * @returns Whether it does.
 */
function isLink(tag: Tag, name: string, value: string): boolean {
    if (value.trim() === "") {
        // Only here does an empty address mean the `<base>`.
        return name !== "ping" && ["a", "area"].includes(tag.name);
    }
    // An SVG image refers to its own parts, whatever the `<base>` says.
    if (tag.isForeign) return !/^\s*#/u.test(value);
    return (
        name !== "content" || tag.get("http-equiv")?.toLowerCase() === "refresh"
    );
}

/**
 * Tell if a form sends its data to the address of the page, whatever the
 * `<base>` says.
 *
 * @param name - The attribute, `action` or `formaction`.
 * @param value - The value, if there is one.
 * @returns Whether it does.
 */
function isOwnAction(name: string, value: string | undefined): boolean {
    // A button without the attribute leaves it to the form.
    return value === undefined ? name === "action" : value.trim() === "";
}

/**
 * Make the addresses of an element work from anywhere. Those that are inlined
 * are replaced later.
 *
 * @param tag - The tag.
 * @param page - The page.
 */
export function moveLinks(tag: Tag, page: Page): void {
    if (!page.movesLinks) return;
    const names = tag.isForeign ? FOREIGN_LINKS : (LINKS.get(tag.name) ?? []);
    for (const name of names) {
        const value = tag.get(name);
        if (name.endsWith("action") && isOwnAction(name, value)) {
            tag.replace(name, page.ownLink);
        } else if (value !== undefined && isLink(tag, name, value)) {
            // Forms send data to the server, even if they name a part of the page.
            const moved =
                name.endsWith("action") && value.includes("#")
                    ? URL.parse(value, page.base)?.href
                    : changeValue(name, value, (address) => page.move(address));
            if (moved !== undefined && moved !== value) {
                tag.replace(name, moved);
            }
        }
    }
}

/**
 * Tell if an element can have addresses.
 *
 * @param name - The name of the element.
 * @param isForeign - Whether it is part of an SVG image.
 * @returns Whether `moveLinks` has something to do.
 */
export function mayLink(name: string, isForeign: boolean): boolean {
    return isForeign || LINKS.has(name);
}
