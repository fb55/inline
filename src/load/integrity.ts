import { createHash } from "node:crypto";

import type { Resource } from "./resource.js";

/**
 * Check a resource against an `integrity` attribute, as browsers do: only the
 * hashes of the strongest algorithm count, and one of them has to match.
 *
 * @param resource - The resource.
 * @param integrity - The attribute, if there is one.
 */
export function checkIntegrity(
    { body }: Resource,
    integrity: string | undefined,
): void {
    const hashes = [
        ...(integrity ?? "").matchAll(
            /(?<=^|\s)sha(?<bits>256|384|512)-(?<hash>[\w+/-]+)/gu,
        ),
    ].map(({ groups }) => ({
        bits: groups?.["bits"] ?? "",
        // Either alphabet will do, with or without padding.
        hash: (groups?.["hash"] ?? "")
            .replaceAll("+", "-")
            .replaceAll("/", "_"),
    }));
    const strongest = hashes
        .map(({ bits }) => bits)
        .toSorted()
        .at(-1);
    if (strongest === undefined) return;
    const actual = createHash(`sha${strongest}`)
        .update(body)
        .digest("base64url");
    if (
        !hashes.some(({ bits, hash }) => bits === strongest && hash === actual)
    ) {
        throw new Error("The resource does not match its integrity attribute");
    }
}
