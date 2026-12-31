import { type PageOptions, inline } from "../index.js";
import { type SiteFile, serve } from "./site.js";

/** Files that most tests use. */
export const files = {
    "image.png": ["image/png", "PNG"],
    "script.js": ["text/javascript", "alert(1);"],
    "style.css": ["text/css", "p { color: red; }"],
} satisfies Record<string, SiteFile>;

/**
 * Inline a page whose files come from a site.
 *
 * @param html - The page.
 * @param more - Files besides the usual ones.
 * @param options - Options for `inline`.
 * @returns The page, with `http://site/` for the address of the site, and what the test may want to know about loading it.
 */
export async function run(
    html: Uint8Array | string,
    more: Record<string, SiteFile> = {},
    options: PageOptions = {},
): Promise<{
    failures: string[];
    html: string;
    removedPolicies: string[];
    requests: string[];
}> {
    const site = await serve({ ...files, ...more });
    const result = await inline(site.base, {
        // Most tests are about what is inlined.
        absoluteLinks: false,
        html,
        ...options,
    });
    return {
        failures: result.failures.map(
            ({ address, error, kind }) =>
                `${kind} ${address.replace(site.base, "")}: ${error.message}`,
        ),
        html: result.html.replaceAll(site.base, "http://site/"),
        removedPolicies: result.removedPolicies,
        requests: site.requests,
    };
}
