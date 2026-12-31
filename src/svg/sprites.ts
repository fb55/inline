import { decodeText } from "../encode/decode.js";
import type { Loading } from "../load/loader.js";
import type { Resource } from "../load/resource.js";
import type { Page } from "../page/page.js";
import type { PendingValue } from "../page/tag.js";
import { HREFS, Sprite } from "./sprite.js";

/**
 * Check that a page can use the elements of a response.
 *
 * @param image - The response.
 * @param origin - The origin of the page.
 */
function checkSvg({ address, essence }: Resource, origin: string): void {
    if (essence !== "image/svg+xml") {
        throw new TypeError(`The type of the image is ${essence}`);
    }
    // Browsers do not follow a redirect to another site here.
    if (address.origin !== origin) {
        throw new Error("The image is not from the origin of the page");
    }
}

/** An SVG image on its way. */
interface SpriteLoading {
    loading: Loading;
    ready: Promise<void>;
    /** The image, if it could be loaded. Known once it is ready. */
    sprite: Sprite | undefined;
    /** Whether the page has it already. */
    isTaken: boolean;
}

/** An image inside a copy. */
interface SpriteImage {
    attributes: Record<string, string>;
    /** The attribute with its address. */
    name: string;
    link: string;
    file: PendingValue;
}

/**
 * Read the fragment of an address.
 *
 * @param address - The address.
 * @returns The `id` it names.
 */
function readFragment({ hash }: URL): string {
    try {
        return decodeURIComponent(hash.slice(1));
    } catch {
        return hash.slice(1);
    }
}

/**
 * The SVG images that a page takes elements from. A `<use>` cannot refer to a
 * `data:` address, so the elements are copied to the end of the page.
 */
export class Sprites {
    readonly #page: Page;
    readonly #files = new Map<string, SpriteLoading>();
    /** All that the copies wait for. */
    readonly #loading: Promise<unknown>[] = [];
    /** The images inside the copies. */
    readonly #images: SpriteImage[] = [];

    /**
     * @param page - The page.
     */
    constructor(page: Page) {
        this.#page = page;
    }

    /**
     * Copy an element of an image to the page.
     *
     * @param address - The address of the image, with the `id` as fragment.
     * @returns The address of the copy, once it is known.
     */
    use(address: URL): PendingValue {
        const file = this.#load(address);
        const id = readFragment(address);
        const ready = this.#copy(file, id);
        this.#loading.push(ready);
        return {
            ready,
            render: () => {
                if (!file.isTaken && !file.loading.take()) return undefined;
                file.isTaken = true;
                if (file.sprite?.has(id) === true) {
                    return `#${file.sprite.rename(id)}`;
                }
                const error = new Error(`The image has no element #${id}`);
                this.#page.loader.fail(address, "image", error);
                return undefined;
            },
        };
    }

    /**
     * Wait for all copies.
     */
    async wait(): Promise<void> {
        // The list grows on the way.
        for (const loading of this.#loading) {
            // oxlint-disable-next-line no-await-in-loop -- They all load at the same time already.
            await loading;
        }
    }

    /**
     * Write the copies.
     *
     * @returns An image that takes no room.
     */
    print(): string {
        for (const { attributes, file, link, name } of this.#images) {
            attributes[name] = file.render() ?? link;
        }
        const groups = Array.from(
            this.#files.values(),
            ({ sprite }) => sprite?.print() ?? "",
        );
        if (groups.every((group) => group === "")) return "";
        return `<svg aria-hidden="true" width="0" height="0" style="position:absolute">${groups.join("")}</svg>`;
    }

    #load(address: URL): SpriteLoading {
        const url = new URL(address);
        url.hash = "";
        const known = this.#files.get(url.href);
        if (known) return known;

        const loading = this.#page.loader.load(url, "image", (image) => {
            checkSvg(image, this.#page.origin);
        });
        const prefix = `inline-${this.#files.size + 1}`;
        const file: SpriteLoading = {
            isTaken: false,
            loading,
            ready: read(),
            sprite: undefined,
        };
        this.#files.set(url.href, file);
        return file;

        /** Read the image, once it is there. */
        async function read(): Promise<void> {
            const image = await loading.ready;
            if (!image) return;
            const source = decodeText(image.body, image.charset, "utf-8");
            file.sprite = new Sprite(source, prefix);
        }
    }

    /**
     * Copy an element, and load the images inside.
     *
     * @param file - The image it comes from.
     * @param id - Its `id`.
     */
    async #copy(file: SpriteLoading, id: string): Promise<void> {
        await file.ready;
        const image = await file.loading.ready;
        if (!image || !file.sprite) return;
        for (const { attribs, name: element } of file.sprite.use(id)) {
            const isImage = element === "image" || element === "feImage";
            for (const name of isImage ? HREFS : []) {
                const address = this.#page.resolve(
                    attribs[name],
                    "image",
                    image.address,
                );
                if (address) {
                    const inner = this.#page.loadAsUrl(address, "image");
                    this.#loading.push(inner.ready);
                    this.#images.push({
                        attributes: attribs,
                        file: inner,
                        link: this.#page.link(address),
                        name,
                    });
                }
            }
        }
    }
}
