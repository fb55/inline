/**
 * An image of a `srcset`. It has a width or a density.
 */
export interface Candidate {
    address: string;
    /** The width of the image in pixels, from a descriptor such as `640w`. */
    width?: number | undefined;
    /** The pixels per CSS pixel, from a descriptor such as `2x`. */
    density?: number | undefined;
}

/**
 * An address and its descriptors. The address ends at a space, and may have
 * commas inside. If it ends with a comma, it has no descriptors.
 */
const CANDIDATE =
    /[\t\n\f\r ,]*(?<address>[^\t\n\f\r ,][^\t\n\f\r ]*)(?:(?<=,)|(?<descriptors>(?:[^(,]|\([^)]*(?:\)|$))*))/guy;

const INTEGER = /^\d+$/u;
const NUMBER = /^-?(?:\d+|\d*\.\d+)(?:e[+-]?\d+)?$/iu;

/**
 * Read the descriptors of an image.
 *
 * @param text - The descriptors.
 * @returns The size, or `undefined` if browsers skip the image.
 */
function parseDescriptors(
    text: string,
): Omit<Candidate, "address"> | undefined {
    const values = new Map<string, number>();
    for (const descriptor of text.match(/[^\t\n\f\r ]+/gu) ?? []) {
        const unit = descriptor.slice(-1);
        const value = descriptor.slice(0, -1);
        const size = Number(value);
        const isValid =
            unit === "x"
                ? NUMBER.test(value) && size >= 0
                : (unit === "w" || unit === "h") &&
                  INTEGER.test(value) &&
                  size > 0;
        if (!isValid || !Number.isFinite(size) || values.has(unit)) {
            return undefined;
        }
        values.set(unit, size);
    }
    const density = values.get("x");
    const width = values.get("w");
    // A height only goes with a width, and a density with neither.
    const isWrong =
        (values.has("h") && width === undefined) ||
        (density !== undefined && values.size > 1);
    if (isWrong) return undefined;
    return width === undefined ? { density: density ?? 1 } : { width };
}

/**
 * Read a `srcset`.
 *
 * @param value - The attribute.
 * @returns The images that browsers choose from.
 */
export function parseSrcset(value: string): Candidate[] {
    const candidates: Candidate[] = [];
    for (const { groups } of value.matchAll(CANDIDATE)) {
        const { address = "", descriptors = "" } = groups ?? {};
        const size = parseDescriptors(descriptors);
        if (size) {
            candidates.push({
                address: address.replace(/(?<!,),+$/u, ""),
                ...size,
            });
        }
    }
    return candidates;
}

/**
 * Write a `srcset`.
 *
 * @param candidates - The images.
 * @returns The attribute.
 */
export function printSrcset(candidates: readonly Candidate[]): string {
    return candidates
        .map(({ address, density, width }) => {
            // An address from another attribute may have spaces around it, and
            // line breaks inside. Commas at the end would not be part of it.
            const safe = address
                .replaceAll(/[\t\n\r]/gu, "")
                .replaceAll(/^[\f ]+|(?<![\f ])[\f ]+$/gu, "")
                .replaceAll(" ", "%20")
                .replace(/(?<!,),+$/u, (commas) => "%2C".repeat(commas.length));
            if (width !== undefined) return `${safe} ${width}w`;
            return density === 1 ? safe : `${safe} ${density}x`;
        })
        .join(", ");
}

/**
 * Find the image with the largest width, or else the largest density. The first
 * of several counts.
 *
 * @param candidates - The images.
 * @returns The largest, or `undefined` if there are none.
 */
export function findLargest(
    candidates: readonly Candidate[],
): Candidate | undefined {
    let largest: Candidate | undefined;
    for (const candidate of candidates) {
        const { density = 0, width = 0 } = candidate;
        const wider = width - (largest?.width ?? 0);
        const denser = density - (largest?.density ?? 0);
        if (!largest || wider > 0 || (wider === 0 && denser > 0)) {
            largest = candidate;
        }
    }
    return largest;
}
