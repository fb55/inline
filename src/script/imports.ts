import { type Import, parse } from "es-module-lexer";

/**
 * A place in a script that depends on where the script is.
 */
export interface ScriptReference {
    start: number;
    end: number;
    /** What the script imports. `undefined` for `import.meta.url`. */
    specifier: string | undefined;
    /** Whether it asks for JSON. */
    isJson: boolean;
}

/** Scripts without one of these have nothing to change. */
const MAY_IMPORT = /\bimport\b|\bfrom\b/u;

/** The options of an `import()` that ask for JSON. */
const JSON_OPTION = /\btype["']?\s*:\s*["']json["']/u;

/** `.url`, as a whole word. */
const URL_PROPERTY = /\.url(?![\w$\\])/uy;

/**
 * Read what the lexer found.
 *
 * @param found - An import.
 * @param code - The script.
 * @returns The reference, or `undefined` if the script can keep it.
 */
function readImport(found: Import, code: string): ScriptReference | undefined {
    const { end, start } = found;
    if (found.type === "import-meta") {
        URL_PROPERTY.lastIndex = end;
        return URL_PROPERTY.test(code)
            ? {
                  end: URL_PROPERTY.lastIndex,
                  isJson: false,
                  specifier: undefined,
                  start,
              }
            : undefined;
    }
    const { attributes, attributesStart, phase, specifier } = found;
    const isGlob = found.type === "dynamic" && found.glob;
    if (specifier === undefined || isGlob || phase === "source") {
        return undefined;
    }
    const type = attributes?.find(([key]) => key === "type")?.[1];
    const options =
        found.type === "dynamic" && attributesStart !== -1
            ? code.slice(attributesStart, found.importEnd)
            : "";
    // The lexer leaves out the quotes of a static import.
    const quote = found.type === "dynamic" ? 0 : 1;
    return {
        end: end + quote,
        isJson: type === "json" || JSON_OPTION.test(options),
        specifier,
        start: start - quote,
    };
}

/**
 * Find the imports of a script whose address is written out.
 *
 * @param code - The script.
 * @returns The imports, and each `import.meta.url`, in order.
 */
export function findImports(code: string): ScriptReference[] {
    if (!MAY_IMPORT.test(code)) return [];
    try {
        const [imports] = parse(code);
        return imports.flatMap((found) => readImport(found, code) ?? []);
    } catch {
        // The browser cannot read it either.
        return [];
    }
}
