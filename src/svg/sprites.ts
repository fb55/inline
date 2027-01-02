import { unescape } from "node:querystring";

import { decodeText } from "../encode/decode.js";
import type { Loading } from "../load/loader.js";
import type { Resource } from "../load/resource.js";
import type { Page } from "../page/page.js";
import type { PendingValue } from "../page/tag.js";
import { Sprite } from "./sprite.js";

/** An SVG image on its way. */
interface SpriteFile {
    loading: Loading;
    /** The image, if the page can use it. Known once it is loaded. */
    sprite: Sprite | undefined;
    /** Whether the page has it already. */
    isTaken: boolean;
}

/**
 * The SVG images that a page takes elements from. A `<use>` cannot refer to a
 * `data:` address, so the elements are copied to the end of the page.
 */
export class Sprites {
    readonly #page: Page;
    readonly #files = new Map<string, SpriteFile>();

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
        return {
            ready: file.loading.ready,
            render: () => {
                // The page gets the file once, however often it is used.
                if (!file.loading.take(file.isTaken ? 0 : undefined)) {
                    return undefined;
                }
                file.isTaken = true;
                // Unlike `decodeURIComponent`, this doesn't throw for a lone `%`.
                const id = unescape(address.hash.slice(1));
                const link = file.sprite?.use(id);
                if (link === undefined) {
                    const error = new Error(`The image has no element #${id}`);
                    this.#page.loader.fail(address, "image", error);
                }
                return link;
            },
        };
    }

    /**
     * Write the copies, once everything before them is written.
     *
     * @returns An image that takes no room.
     */
    print(): string {
        const copies = Array.from(
            this.#files.values(),
            ({ sprite }) => sprite?.print() ?? "",
        ).join("");
        return (
            copies &&
            `<svg aria-hidden="true" width="0" height="0" style="position:absolute">${copies}</svg>`
        );
    }

    #load(address: URL): SpriteFile {
        const key = address.href.replace(/#.*/u, "");
        const known = this.#files.get(key);
        if (known) return known;

        const prefix = `inline-${this.#files.size + 1}-`;
        const check = ({ address: from, ...image }: Resource): void => {
            if (image.essence !== "image/svg+xml") {
                throw new TypeError(
                    `The type of the image is ${image.essence}`,
                );
            }
            // Browsers do not follow a redirect to another site here.
            if (from.origin !== this.#page.origin) {
                throw new Error("The image is not from the origin of the page");
            }
            const source = decodeText(image.body, image.charset, "utf-8");
            file.sprite = new Sprite(source, prefix);
        };
        const file: SpriteFile = {
            isTaken: false,
            loading: this.#page.loader.load(address, "image", check),
            sprite: undefined,
        };
        this.#files.set(key, file);
        return file;
    }
}
