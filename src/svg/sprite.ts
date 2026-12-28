import { render } from "dom-serializer";
import {
    type Document,
    type Element,
    isCDATA,
    type ParentNode,
    isTag,
    isText,
} from "domhandler";
import { DomUtils, parseDocument } from "htmlparser2";

/** What draws something. Scripts, links and HTML do not work in a `<use>`. */
const DRAWING =
    /^(?:animate(?:Motion|Transform)?|circle|clipPath|defs|desc|ellipse|fe[A-Z]\w+|filter|g|image|line|linearGradient|marker|mask|metadata|mpath|path|pattern|polygon|polyline|radialGradient|rect|set|stop|svg|switch|symbol|text|textPath|title|tspan|use|view)$/u;

/** Attributes to copy. Those for events do not work in a `<use>`. */
const ATTRIBUTE = /^(?!on)[a-z][\w:.-]*$/iu;

/** Attributes with names that would mean something else in the page. */
const NAMES = new Set(["class", "id"]);

/** Elements inside each other. Real images need far fewer. */
const MAX_DEPTH = 256;

/** The attributes that name other elements or files. */
export const HREFS: readonly string[] = ["href", "xlink:href"];

/**
 * Read an image. What is nested too deep is left out, as writing it would
 * exceed the stack.
 *
 * @param source - The image.
 * @returns Its tree.
 */
function parseImage(source: string): Document {
    const document = parseDocument(source, { xmlMode: true });
    let level: ParentNode[] = [document];
    for (let depth = 0; depth < MAX_DEPTH; depth++) {
        level = level.flatMap(({ children }) =>
            children.filter((child) => isTag(child)),
        );
    }
    for (const element of level) element.children = [];
    return document;
}

/**
 * An SVG image whose elements are used one by one.
 */
export class Sprite {
    readonly #document: Document;
    readonly #ids = new Map<string, Element>();
    /** The texts of all `<style>` elements, and the animations they name. */
    readonly #styles: string[] = [];
    readonly #animations: ReadonlySet<string | undefined>;
    /** The elements to copy, and those around them. */
    readonly #copied = new Set<Element>();
    readonly #parents = new Set<unknown>();
    /** Goes before each `id`, class and animation. */
    readonly #prefix: string;

    /**
     * @param source - The image.
     * @param prefix - What goes before each `id`, class and animation.
     */
    constructor(source: string, prefix: string) {
        this.#prefix = prefix;
        this.#document = parseImage(source);
        for (const element of this.#findElements()) {
            const { id = "" } = element.attribs;
            if (!this.#ids.has(id)) this.#ids.set(id, element);
            if (element.name === "style") {
                this.#styles.push(DomUtils.textContent(element));
            }
        }
        this.#animations = new Set(
            Array.from(
                this.#styles
                    .join("\n")
                    .matchAll(/@(?:-\w+-)?keyframes\s+(?<name>[\w-]+)/gu),
                ({ groups }) => groups?.["name"],
            ),
        );
    }

    /**
     * Tell if the image has an element.
     *
     * @param id - The `id` of the element.
     * @returns Whether it does.
     */
    has(id: string): boolean {
        return this.#ids.has(id);
    }

    /**
     * Copy an element, and those it refers to.
     *
     * @param id - The `id` of the element.
     * @returns All elements that are new in the copy.
     */
    use(id: string): Element[] {
        const added: Element[] = [];
        const wanted = new Set([id]);
        // The set grows on the way.
        for (const next of wanted) {
            const element = this.#ids.get(next);
            if (element) this.#copy(element, added, wanted);
        }
        return added;
    }

    /**
     * Find out what an element is called in the page.
     *
     * @param id - The `id` in the image.
     * @returns The `id` in the page.
     */
    rename(id: string): string {
        return `${this.#prefix}-${id}`;
    }

    /**
     * Write what is copied.
     *
     * @returns A group with the elements, or nothing if there are none.
     */
    print(): string {
        if (this.#copied.size === 0) return "";
        const root = this.#document;
        const styles = this.#styles
            .map((text) => this.#moveStyle(text))
            .map(
                (css) =>
                    `<style>${css.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</style>`,
            )
            .join("");
        for (const parent of [root, ...this.#findElements()]) {
            const isCopied = isTag(parent) && this.#copied.has(parent);
            parent.children = parent.children.filter((child) =>
                isTag(child)
                    ? DRAWING.test(child.name) &&
                      (this.#copied.has(child) || this.#parents.has(child))
                    : isCopied && (isText(child) || isCDATA(child)),
            );
            if (isTag(parent)) this.#moveAttributes(parent);
        }
        const copy = render(root, {
            // oxlint-disable-next-line unicorn/text-encoding-identifier-case -- The only name it takes.
            encodeEntities: "utf8",
            selfClosingTags: false,
            xmlMode: true,
        });
        return `<g>${styles}${copy}</g>`;
    }

    /**
     * Keep a stylesheet from changing the rest of the page. Chrome does not
     * apply `@scope` in a `<use>`, so classes get other names, as each `id`
     * does. Selectors without either would match other images, so they go.
     *
     * @param css - The stylesheet.
     * @returns The stylesheet for the page.
     */
    #moveStyle(css: string): string {
        const text = css.replaceAll(/\/\*(?:.*?\*\/|.*$)/gsu, "");
        return this.#renameAnimations(text)
            .replaceAll(
                /(?<=url\(\s*["']?)#(?<id>[^"')\s]+)/gu,
                (match, id: string) => this.#renameReference(match, id),
            )
            .replaceAll(/[^{};]+\{?/gu, (prelude) => {
                // `from`, `to` and percentages are parts of an animation.
                const isSelector =
                    prelude.endsWith("{") &&
                    !/^\s*(?:@|(?:from|to|[\d.]+%)\s*[,{])/u.test(prelude);
                if (!isSelector) return prelude;
                return prelude
                    .split(",")
                    .map((selector) =>
                        /[#.]/u.test(selector)
                            ? selector.replaceAll(
                                  /(?<=[#.])(?=[a-z_-])/giu,
                                  `${this.#prefix}-`,
                              )
                            : selector.replace(/[^{]+/u, ":not(*)"),
                    )
                    .join(",");
            });
    }

    #renameAnimations(css: string): string {
        return css.replaceAll(
            /(?:@(?:-\w+-)?keyframes|animation(?:-name)?\s*:)[^;{}]*/gu,
            (part) =>
                part.replaceAll(/[\w-]+/gu, (word) =>
                    this.#animations.has(word) ? this.rename(word) : word,
                ),
        );
    }

    #findElements(): Element[] {
        return DomUtils.findAll(() => true, this.#document.children);
    }

    /**
     * Mark an element, and note what it refers to.
     *
     * @param target - The element.
     * @param added - Gets the elements that are new in the copy.
     * @param wanted - Gets the `id` of each element that is needed too.
     */
    #copy(target: Element, added: Element[], wanted: Set<string>): void {
        let { parent } = target;
        while (parent && !this.#parents.has(parent)) {
            this.#parents.add(parent);
            ({ parent } = parent);
        }
        const elements = [target];
        // The list grows on the way.
        for (const element of elements) {
            if (!this.#copied.has(element)) {
                this.#copied.add(element);
                added.push(element);
                for (const child of element.children) {
                    if (isTag(child)) elements.push(child);
                }
                for (const [name, value] of Object.entries(element.attribs)) {
                    this.#renameReferences(name, value, wanted);
                }
            }
        }
    }

    #renameReferences(
        name: string,
        value: string,
        found?: Set<string>,
    ): string {
        const pattern = HREFS.includes(name)
            ? /^\s*#(?<id>.+)$/u
            : /(?<=url\(\s*["']?)#(?<id>[^"')\s]+)/gu;
        return value.replace(pattern, (match, id: string) => {
            found?.add(id);
            return this.#renameReference(match, id);
        });
    }

    #renameReference(match: string, id: string | undefined): string {
        return id !== undefined && this.#ids.has(id)
            ? `#${this.rename(id)}`
            : match;
    }

    #moveAttributes(element: Element): void {
        element.attribs = Object.fromEntries(
            Object.entries(element.attribs)
                .filter(
                    ([name]) =>
                        ATTRIBUTE.test(name) && !name.startsWith("xmlns"),
                )
                .map(([name, value]) => [name, this.#moveValue(name, value)]),
        );
    }

    #moveValue(name: string, value: string): string {
        if (NAMES.has(name)) {
            return value.replaceAll(/\S+/gu, (word) => this.rename(word));
        }
        const text = this.#renameReferences(name, value);
        return name === "style" ? this.#renameAnimations(text) : text;
    }
}
