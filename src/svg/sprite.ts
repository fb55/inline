import { Parser } from "htmlparser2";

/** What draws or names something. Scripts, links and HTML do not work in a `<use>`. */
const DRAWING =
    /^(?:animate(?:Motion|Transform)?|circle|clipPath|defs|desc|ellipse|fe[A-Z]\w+|filter|g|image|line|linearGradient|marker|mask|mpath|path|pattern|polygon|polyline|radialGradient|rect|set|stop|svg|switch|symbol|text|textPath|title|tspan|use)$/u;

/**
 * Attributes to copy. Those for events do not work in a `<use>`, and a class
 * would get the styles of the page.
 */
const ATTRIBUTE = /^(?!on|class$|xmlns)[a-z][\w:.-]*$/iu;

/** The addresses in an attribute: all of an `href`, or each `url()`. */
const HREF = /^(?<start>\s*)(?<address>.*)$/su;
const URLS = /(?<start>url\(\s*["']?)(?<address>[^"')\s]*)/giu;

/** An element of the image. */
interface SpriteElement {
    /** Its place in the text. */
    start: number;
    end: number;
    children: SpriteElement[];
    /** The `id` of each element it refers to. */
    references: string[];
    isCopied: boolean;
}

/**
 * Write text for the page.
 *
 * @param text - The text.
 * @returns The text, with escapes for an element or an attribute.
 */
function escapeText(text: string): string {
    return text
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll('"', "&quot;");
}

/**
 * An SVG image whose elements are used one by one. It comes without its
 * `<style>` elements: Firefox and Safari ignore them in a `<use>`, and here
 * they would change the page.
 */
export class Sprite {
    /** Goes before each `id`. */
    readonly #prefix: string;
    /** The image, as it is written into the page. */
    #text = "";
    /** All elements in order, and those with an `id`. */
    readonly #elements: SpriteElement[] = [];
    readonly #ids = new Map<string, SpriteElement>();

    /**
     * Read an image. Throws if it needs other files.
     *
     * @param source - The image.
     * @param prefix - What goes before each `id`.
     */
    constructor(source: string, prefix: string) {
        this.#prefix = prefix;
        const open: SpriteElement[] = [];
        /** How many elements are open that are left out. */
        let skipped = 0;
        /** In a `<title>` or `<desc>`. The page reads both as HTML: only text. */
        let isName = false;
        const parser = new Parser(
            {
                onclosetag: (name) => {
                    if (skipped > 0) {
                        skipped--;
                        return;
                    }
                    isName = false;
                    this.#text += `</${name}>`;
                    const element = open.pop();
                    if (element) element.end = this.#text.length;
                },
                onopentag: (name, attributes) => {
                    if (skipped > 0 || isName || !DRAWING.test(name)) {
                        skipped++;
                        return;
                    }
                    isName = name === "title" || name === "desc";
                    const element = this.#addElement(name, attributes);
                    open.at(-1)?.children.push(element);
                    open.push(element);
                },
                ontext: (text) => {
                    if (skipped === 0 || isName) {
                        this.#text += escapeText(text);
                    }
                },
            },
            { xmlMode: true },
        );
        parser.end(source);
    }

    /**
     * Copy an element, and those it refers to.
     *
     * @param id - The `id` of the element.
     * @returns The address of the copy, or `undefined` if there is no such
     *   element.
     */
    use(id: string): string | undefined {
        const target = this.#ids.get(id);
        if (!target) return undefined;
        const wanted = [target];
        // The list grows on the way.
        for (const element of wanted) {
            if (!element.isCopied) {
                element.isCopied = true;
                for (const child of element.children) wanted.push(child);
                for (const reference of element.references) {
                    const other = this.#ids.get(reference);
                    if (other) wanted.push(other);
                }
            }
        }
        return `#${this.#prefix}${id}`;
    }

    /**
     * Write what is copied.
     *
     * @returns The elements.
     */
    print(): string {
        let result = "";
        let position = 0;
        for (const { end, isCopied, start } of this.#elements) {
            // What is inside another element is there already.
            if (isCopied && start >= position) {
                result += this.#text.slice(start, end);
                position = end;
            }
        }
        return result;
    }

    #addElement(
        name: string,
        attributes: Readonly<Record<string, string>>,
    ): SpriteElement {
        const element: SpriteElement = {
            children: [],
            end: 0,
            isCopied: false,
            references: [],
            start: this.#text.length,
        };
        this.#elements.push(element);
        this.#text += `<${name}`;
        for (const [key, value] of Object.entries(attributes)) {
            // The first of several elements with an `id` counts.
            if (key === "id" && !this.#ids.has(value)) {
                this.#ids.set(value, element);
            }
            if (ATTRIBUTE.test(key)) {
                const moved =
                    key === "id"
                        ? this.#prefix + value
                        : this.#moveValue(key, value, element.references);
                this.#text += ` ${key}="${escapeText(moved)}"`;
            }
        }
        this.#text += ">";
        return element;
    }

    #moveValue(name: string, value: string, references: string[]): string {
        return value.replace(
            /(?:^|:)href$/u.test(name) ? HREF : URLS,
            (match, start: string, address: string) => {
                if (address.startsWith("#")) {
                    references.push(address.slice(1));
                    return `${start}#${this.#prefix}${address.slice(1)}`;
                }
                if (address === "" || /^data:/iu.test(address)) return match;
                throw new Error("The image needs other files");
            },
        );
    }
}
