/**
 * Text that has to wait for a resource.
 */
export interface Pending<Text = string> {
    /** Settles once everything is loaded. Does not reject. */
    ready: Promise<unknown>;
    /** Writes the text. Called once, in the order of the page. */
    render: () => Text;
}

/** A part of the result. */
export type Piece = Pending | string;

/**
 * The result, piece by piece, in the order of the page.
 */
export class Output {
    #pieces: Piece[] = [];

    /**
     * Add a piece at the end.
     *
     * @param piece - The piece.
     */
    add(piece: Piece): void {
        if (piece !== "") this.#pieces.push(piece);
    }

    /**
     * Take the text of all pieces so far, waiting for resources on the way.
     *
     * @yields The text.
     */
    async *read(): AsyncGenerator<string, void, undefined> {
        const pieces = this.#pieces;
        this.#pieces = [];
        for (const piece of pieces) {
            if (typeof piece === "string") {
                yield piece;
            } else {
                // oxlint-disable-next-line no-await-in-loop -- They all load at the same time already.
                await piece.ready;
                yield piece.render();
            }
        }
    }
}
