import type { Pending } from "./output.js";

/**
 * An attribute, with its place in the source of its tag.
 */
export interface Attribute {
    /** The value, decoded. */
    value: string;
    /** The attribute as it is written. */
    source: string;
}

/** New values for attributes. `undefined` removes one. */
export type Changes = Readonly<Record<string, string | undefined>>;

/** A new value that is not known yet. `undefined` leaves the attribute. */
export type PendingValue = Pending<string | undefined>;

/**
 * Write an attribute.
 *
 * @param name - The name.
 * @param value - The value, or `undefined` for no attribute.
 * @returns The attribute with a space before it, or nothing.
 */
function printAttribute(name: string, value: string | undefined): string {
    if (value === undefined) return "";
    const escaped = value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
    return ` ${name}="${escaped}"`;
}

/**
 * A start tag of the page.
 */
export class Tag {
    /** The name in lowercase. */
    readonly name: string;
    readonly #sourceName: string;
    readonly #attributes: ReadonlyMap<string, Attribute>;
    /** What follows the last attribute, such as `>`. */
    readonly #tail: string;
    readonly #values = new Map<string, PendingValue>();

    /**
     * @param name - The name, as it is written.
     * @param attributes - The attributes, by lowercase name.
     * @param tail - What follows the last attribute.
     */
    constructor(
        name: string,
        attributes: ReadonlyMap<string, Attribute>,
        tail: string,
    ) {
        this.name = name.toLowerCase();
        this.#sourceName = name;
        this.#attributes = attributes;
        this.#tail = tail;
    }

    /**
     * Whether an attribute gets a new value.
     *
     * @returns Whether `set` was called.
     */
    get isChanged(): boolean {
        return this.#values.size > 0;
    }

    /**
     * Read an attribute.
     *
     * @param name - The name.
     * @returns The value, or `undefined` if the tag has no such attribute.
     */
    get(name: string): string | undefined {
        return this.#attributes.get(name)?.value;
    }

    /**
     * Give an attribute another value.
     *
     * @param name - The name of an attribute the tag has.
     * @param value - The value, once it is known.
     */
    set(name: string, value: PendingValue): void {
        this.#values.set(name, value);
    }

    /** Wait until all values are known. */
    async wait(): Promise<void> {
        await Promise.all(
            Array.from(this.#values.values(), ({ ready }) => ready),
        );
    }

    /**
     * Write the tag. What does not change is copied.
     *
     * @param changes - More attributes to change.
     * @param name - Another name for the element.
     * @returns The tag.
     */
    print(changes: Changes = {}, name?: string): string {
        let result = `<${name ?? this.#sourceName}`;
        for (const [key, { source }] of this.#attributes) {
            if (Object.hasOwn(changes, key)) {
                result += printAttribute(key, changes[key]);
            } else {
                const value = this.#values.get(key)?.render();
                result +=
                    value === undefined
                        ? ` ${source}`
                        : printAttribute(key, value);
            }
        }
        // A `/` says nothing on an HTML element with a new name.
        return result + (name === undefined ? this.#tail : ">");
    }
}
