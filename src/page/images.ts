import type { ResourceKind } from "../options.js";
import type { Pending } from "./output.js";
import type { Page } from "./page.js";
import {
    type Candidate,
    findLargest,
    parseSrcset,
    printSrcset,
} from "./srcset.js";
import type { PendingValue, Tag } from "./tag.js";

/** The image types that every current browser reads. */
const COMMON_TYPES =
    /^image\/(?:apng|avif|bmp|gif|jpeg|png|svg\+xml|webp)(?:;|$)/iu;

/** The names an icon goes by. */
const ICONS = new Set([
    "apple-touch-icon",
    "apple-touch-icon-precomposed",
    "icon",
    "mask-icon",
]);

/**
 * Inline the resource an attribute names.
 *
 * @param tag - The tag.
 * @param page - The page.
 * @param attribute - The name of the attribute, and what the resource is.
 */
export function inlineAttribute(
    tag: Tag,
    page: Page,
    {
        kind = "image",
        name,
    }: { kind?: Exclude<ResourceKind, "style">; name: string },
): undefined {
    const address = page.resolve(tag.get(name), kind);
    if (address) tag.set(name, page.loadAsUrl(address, kind));
}

/**
 * Find the images that browsers choose from.
 *
 * @param tag - An `<img>`, or a `<source>` of a `<picture>`.
 * @returns The images.
 */
function findCandidates(tag: Tag): Candidate[] {
    const candidates = parseSrcset(tag.get("srcset") ?? "");
    const src = tag.name === "img" ? (tag.get("src") ?? "") : "";
    const needsSource = !candidates.some(
        ({ density, width }) => width !== undefined || density === 1,
    );
    if (needsSource && src.trim() !== "") {
        candidates.push({ address: src, density: 1 });
    }
    return candidates;
}

/**
 * Load an image of a `srcset`.
 *
 * @param candidate - The image.
 * @param page - The page.
 * @returns Its new address, once it is loaded. `undefined` if it stays a link.
 */
function loadCandidate(
    { address }: Candidate,
    page: Page,
): PendingValue | undefined {
    const url = page.resolve(address, "image");
    if (url) return page.loadAsUrl(url, "image");
    // An image that is in the page already is as good as one that was loaded.
    return /^\s*data:/iu.test(address)
        ? { ready: Promise.resolve(), render: () => address }
        : undefined;
}

/**
 * Inline a `srcset`.
 *
 * @param tag - The tag.
 * @param candidates - The images that browsers choose from.
 * @param page - The page.
 * @returns What to write, or `undefined` to leave the tag.
 */
function inlineSet(
    tag: Tag,
    candidates: readonly Candidate[],
    page: Page,
): Pending | undefined {
    const largest = findLargest(candidates);
    if (!largest || !page.inlines("image")) return undefined;
    const chosen = page.keepsAllSizes ? candidates : [largest];
    const images = chosen.map((candidate) => ({
        candidate,
        file: loadCandidate(candidate, page),
        link: page.move(candidate.address) ?? candidate.address,
    }));
    if (images.every(({ file }) => file === undefined)) return undefined;

    return {
        ready: Promise.all([
            tag.wait(),
            ...images.map(({ file }) => file?.ready),
        ]),
        render() {
            const urls = images.map(({ file }) => file?.render());
            if (urls.every((url) => url === undefined)) return tag.print();
            const srcset = printSrcset(
                images.map(({ candidate, link }, index) => ({
                    address: urls[index] ?? link,
                    density: candidate.density,
                    width: candidate.width,
                })),
            );
            // Next to densities, `src` counts as one more image. Next to
            // widths, browsers ignore it.
            return tag.print(
                largest.width === undefined
                    ? { src: undefined, srcset }
                    : { srcset },
            );
        },
    };
}

/**
 * Inline an `<img>`.
 *
 * @param tag - The tag.
 * @param page - The page.
 * @returns What to write, or `undefined` to write the tag.
 */
export function inlineImage(tag: Tag, page: Page): Pending | undefined {
    // Browsers show an earlier `<source>`.
    if (page.picture?.isDecided === true) return undefined;
    if (tag.get("srcset") !== undefined) {
        return inlineSet(tag, findCandidates(tag), page);
    }
    inlineAttribute(tag, page, { name: "src" });
    return undefined;
}

/**
 * Note that a `<picture>` starts.
 *
 * @param _tag - The tag.
 * @param page - The page.
 */
export function startPicture(_tag: Tag, page: Page): undefined {
    page.picture = { isDecided: false };
}

/**
 * Inline a `<source>`, of a `<picture>` or of a video.
 *
 * @param tag - The tag.
 * @param page - The page.
 * @returns What to write, or `undefined` to write the tag.
 */
export function inlineSource(tag: Tag, page: Page): Pending | undefined {
    const { picture } = page;
    if (!picture) {
        inlineAttribute(tag, page, { kind: "media", name: "src" });
        return undefined;
    }
    if (picture.isDecided) return undefined;
    const candidates = findCandidates(tag);
    const type = tag.get("type")?.trim() ?? "";
    // From here on, every browser has found an image.
    picture.isDecided =
        candidates.length > 0 &&
        /^\s*(?:all\s*)?$/iu.test(tag.get("media") ?? "") &&
        (type === "" || COMMON_TYPES.test(type));
    return inlineSet(tag, candidates, page);
}

/**
 * Inline a `<video>`, an `<audio>` or a `<track>`.
 *
 * @param tag - The tag.
 * @param page - The page.
 */
export function inlineMedia(tag: Tag, page: Page): undefined {
    inlineAttribute(tag, page, { kind: "media", name: "src" });
    if (tag.name === "video") inlineAttribute(tag, page, { name: "poster" });
}

/**
 * Inline an `<input type="image">`.
 *
 * @param tag - The tag.
 * @param page - The page.
 */
export function inlineImageButton(tag: Tag, page: Page): undefined {
    if (tag.get("type")?.toLowerCase() === "image") {
        inlineAttribute(tag, page, { name: "src" });
    }
}

/**
 * Inline the image behind a table or the page.
 *
 * @param tag - The tag.
 * @param page - The page.
 */
export function inlineBackground(tag: Tag, page: Page): undefined {
    inlineAttribute(tag, page, { name: "background" });
}

/**
 * Inline an image inside an SVG image.
 *
 * @param tag - An `<image>` or `<feImage>`.
 * @param page - The page.
 */
export function inlineSvgImage(tag: Tag, page: Page): undefined {
    const name = tag.get("href") === undefined ? "xlink:href" : "href";
    // A fragment is a part of the image, whatever the `<base>` is.
    if (/^\s*#/u.test(tag.get(name) ?? "")) return;
    inlineAttribute(tag, page, { name });
}

/**
 * Inline what a `<use>` shows from another file.
 *
 * @param tag - The tag.
 * @param page - The page.
 */
export function inlineSvgUse(tag: Tag, page: Page): undefined {
    // A shadow root, which a template often becomes, does not see the copy.
    if (page.templates.length > 0) return;
    const name = tag.get("href") === undefined ? "xlink:href" : "href";
    const address = page.resolve(tag.get(name), "image");
    // Browsers compare with the page here, not with its `<base>`.
    if (address && address.hash !== "" && address.origin === page.origin) {
        tag.set(name, page.sprites.use(address));
    }
}

/**
 * Inline an icon.
 *
 * @param tag - A `<link>`.
 * @param page - The page.
 * @returns `undefined`, to write the tag.
 */
export function inlineIcon(tag: Tag, page: Page): Pending | undefined {
    if (tag.relations.some((name) => ICONS.has(name))) {
        inlineAttribute(tag, page, { name: "href" });
    }
    return undefined;
}
