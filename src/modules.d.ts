// The parts of these untyped CommonJS dependencies that inline uses.

declare module "cornet" {
    import type { EventEmitter } from "node:events";

    /** A DOM handler that calls back for each element matching a selector. */
    // oxlint-disable-next-line unicorn/prefer-event-target -- cornet 2 extends it.
    export default class Cornet extends EventEmitter {
        constructor(options?: object);
        // oxlint-disable-next-line typescript/no-explicit-any -- inline types the domhandler 2 nodes itself.
        select(selector: string, cb: (elem: any) => void): void;
        onparserinit(parser: object): void;
        onreset(): void;
        onend(): void;
        onerror(error: Error): void;
        onclosetag(): void;
        onopentag(name: string, attribs: Record<string, string>): void;
        ontext(data: string): void;
        oncomment(data: string): void;
        oncdatastart(): void;
        oncommentend(): void;
        onprocessinginstruction(name: string, data: string): void;
    }
}

declare module "minreq" {
    import type { IncomingHttpHeaders } from "node:http";

    /** Request a resource. */
    export default function minreq(
        options: { uri: string; only2xx?: boolean },
        cb: (
            error: Error | null,
            response?: {
                location: string;
                statusCode: number;
                headers: IncomingHttpHeaders;
            },
            body?: Buffer,
        ) => void,
    ): void;
}
