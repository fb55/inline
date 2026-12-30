import { type Import, parse } from "es-module-lexer";

/**
 * A place in a script that depends on where the script is.
 */
export interface ScriptReference {
    start: number;
    end: number;
    /** What the script imports. `undefined` for `import.meta`. */
    specifier: string | undefined;
    /** Whether it asks for JSON. */
    isJson: boolean;
}

/** Scripts without one of these have nothing to change. */
const MAY_IMPORT = /\bimport\b|\bfrom\b/u;

/** The options of an `import()` that ask for JSON. */
const JSON_OPTION = /\btype["']?\s*:\s*["']json["']/u;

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
        return { end, isJson: false, specifier: undefined, start };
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
 * Tell if a module has a default export, which `export *` leaves out.
 *
 * @param code - The module.
 * @returns Whether it has.
 */
export function hasDefault(code: string): boolean {
    if (!/\bdefault\b/u.test(code)) return false;
    try {
        return parse(code)[1].some(
            (found) => "name" in found && found.name === "default",
        );
    } catch {
        return false;
    }
}

/**
 * Tell if a classic script may import something, also from a computed address.
 *
 * @param code - The script.
 * @returns Whether it has an `import()`, or the lexer cannot read it. With the
 *   syntax of a module, it does not run.
 */
export function mayImport(code: string): boolean {
    if (!/\bimport\b/u.test(code)) return false;
    try {
        const { 0: imports, 3: hasModuleSyntax } = parse(code);
        return (
            !hasModuleSyntax && imports.some(({ type }) => type === "dynamic")
        );
    } catch {
        return true;
    }
}

/**
 * Find the imports of a script whose address is written out.
 *
 * @param code - The script.
 * @param isModule - Whether it is a module. Others with the syntax of one do
 *   not run.
 * @returns The imports, and each `import.meta`, in order.
 */
export function findImports(
    code: string,
    isModule: boolean,
): ScriptReference[] {
    if (!MAY_IMPORT.test(code)) return [];
    try {
        const { 0: imports, 3: hasModuleSyntax } = parse(code);
        if (hasModuleSyntax && !isModule) return [];
        return imports.flatMap((found) => readImport(found, code) ?? []);
    } catch {
        // The browser cannot read it either.
        return [];
    }
}
