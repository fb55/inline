import type { Pending, Piece } from "./output.js";

/**
 * A place in the page whose text depends on what follows it. It is filled by
 * the end of the page.
 */
export class Place implements Pending {
    readonly ready: Promise<unknown>;
    readonly #resolve: (ready?: Promise<unknown>) => void;
    #piece: Piece | undefined;

    constructor() {
        const { promise, resolve } = Promise.withResolvers<unknown>();
        this.ready = promise;
        this.#resolve = resolve;
    }

    /**
     * Whether it is known what goes there.
     *
     * @returns Whether `fill` was called.
     */
    get isFilled(): boolean {
        return this.#piece !== undefined;
    }

    /**
     * Say what goes there. Only the first call counts.
     *
     * @param piece - The text.
     */
    fill(piece: Piece): void {
        this.#piece ??= piece;
        this.#resolve(typeof piece === "string" ? undefined : piece.ready);
    }

    /**
     * Write the text.
     *
     * @returns The text.
     */
    render(): string {
        const piece = this.#piece ?? "";
        return typeof piece === "string" ? piece : piece.render();
    }
}
