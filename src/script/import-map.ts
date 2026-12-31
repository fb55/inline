/** Addresses by what scripts import. `null` stands for a wrong address. */
type Addresses = ReadonlyMap<string, URL | null>;

/** Writes an address for the page. */
type Link = (address: URL) => string;

/** Writes a module that stands for another, if the page has that inside. */
type Alias = (address: URL) => string | undefined;

/**
 * Read an object from JSON.
 *
 * @param value - Any value.
 * @returns Its entries, or none if it is something else.
 */
function readObject(value: unknown): [string, unknown][] {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? Object.entries(value)
        : [];
}

/**
 * Read what a script imports as an address, as opposed to a name.
 *
 * @param specifier - What the script imports.
 * @param base - The address of the script.
 * @returns The address, or `null` for a name.
 */
function parseAddress(specifier: string, base: URL): URL | null {
    const isRelative = /^\.{0,2}\//u.test(specifier);
    return URL.parse(specifier, isRelative ? base : undefined);
}

/**
 * Read the addresses of an import map.
 *
 * @param value - The object from the map.
 * @param base - What they resolve against.
 * @returns The full addresses.
 */
function readAddresses(value: unknown, base: URL): Addresses {
    return new Map(
        readObject(value).map(([key, address]) => {
            const full =
                typeof address === "string"
                    ? parseAddress(address, base)
                    : null;
            const isWrong =
                key.endsWith("/") && full?.href.endsWith("/") !== true;
            return [
                parseAddress(key, base)?.href ?? key,
                isWrong ? null : full,
            ];
        }),
    );
}

/**
 * Look an import up.
 *
 * @param name - The import, as a full address if it is one.
 * @param addresses - The addresses of the map.
 * @returns The address, `null` if the map blocks it, or `undefined` if the map
 *   does not have it.
 */
function find(name: string, addresses: Addresses): URL | null | undefined {
    const exact = addresses.get(name);
    if (exact !== undefined) return exact;
    // Only addresses of the web and of files have directories.
    if (/^(?!(?:file|ftp|https?|wss?):)[a-z][\w+.-]*:/iu.test(name)) {
        return undefined;
    }
    let prefix: string | undefined;
    for (const key of addresses.keys()) {
        const isLonger = key.length > (prefix?.length ?? 0);
        if (isLonger && key.endsWith("/") && name.startsWith(key)) prefix = key;
    }
    if (prefix === undefined) return undefined;
    const directory = addresses.get(prefix);
    if (!directory) return null;
    const address = URL.parse(name.slice(prefix.length), directory);
    // Browsers block what leads out of the directory.
    return address?.href.startsWith(directory.href) === true ? address : null;
}

/**
 * Write a part of an import map.
 *
 * @param entries - The part, by address or name.
 * @param link - Writes an address for the page.
 * @param print - Writes a value.
 * @returns The part, with its addresses as they are for the page.
 */
function printPart<Value>(
    entries: ReadonlyMap<string, Value>,
    link: Link,
    print: (value: Value, key: string) => unknown,
): Record<string, unknown> {
    return Object.fromEntries(
        Array.from(entries, ([key, value]) => {
            const address = URL.parse(key);
            return [address ? link(address) : key, print(value, key)];
        }),
    );
}

/**
 * The import maps of a page, as one.
 */
export class ImportMap {
    #imports: Addresses = new Map();
    /** More imports, for the scripts whose address starts with the key. */
    readonly #scopes = new Map<string, Addresses>();
    /** Integrity attributes by address. */
    readonly #integrity = new Map<string, string>();

    /**
     * Add a map. What earlier maps say comes first.
     *
     * @param text - The map, as JSON.
     * @param base - What its addresses resolve against.
     */
    add(text: string, base: URL): void {
        const map = new Map(readObject(JSON.parse(text)));
        const imports = readAddresses(map.get("imports"), base);
        this.#imports = new Map([...imports, ...this.#imports]);
        for (const [scope, value] of readObject(map.get("scopes"))) {
            const key = URL.parse(scope, base)?.href;
            if (key !== undefined) {
                const addresses = readAddresses(value, base);
                const earlier = this.#scopes.get(key) ?? [];
                this.#scopes.set(key, new Map([...addresses, ...earlier]));
            }
        }
        for (const [key, value] of readObject(map.get("integrity"))) {
            const address = parseAddress(key, base)?.href;
            if (
                address !== undefined &&
                typeof value === "string" &&
                !this.#integrity.has(address)
            ) {
                this.#integrity.set(address, value);
            }
        }
    }

    /**
     * Find what a script imports.
     *
     * @param specifier - What the script says.
     * @param base - The address of the script.
     * @returns The address, or `null` if the import fails.
     */
    resolve(specifier: string, base: URL): URL | null {
        const address = parseAddress(specifier, base);
        const scopes = [...this.#scopes]
            .filter(
                ([scope]) =>
                    scope === base.href ||
                    (scope.endsWith("/") && base.href.startsWith(scope)),
            )
            .toSorted(([left], [right]) => right.length - left.length)
            .map(([, addresses]) => addresses);
        for (const addresses of [...scopes, this.#imports]) {
            const found = find(address?.href ?? specifier, addresses);
            if (found !== undefined) return found;
        }
        return address;
    }

    /**
     * Tell if some script would get another file for an address.
     *
     * @param address - The full address.
     * @returns Whether the map has it.
     */
    has(address: URL): boolean {
        return [this.#imports, ...this.#scopes.values()].some(
            (addresses) => find(address.href, addresses) !== undefined,
        );
    }

    /**
     * Find the integrity attribute for a script that has none itself.
     *
     * @param address - The address of the script.
     * @returns The attribute, if the map has one.
     */
    findIntegrity(address: URL): string | undefined {
        return this.#integrity.get(address.href);
    }

    /**
     * Write the map.
     *
     * @param modules - More imports, by name.
     * @param link - Writes an address for the page.
     * @param alias - Writes a module for an address that the page has inside,
     *   for scripts that put the name together.
     * @returns The map as JSON that can stand in a `<script>`, or `undefined`
     *   if it is empty.
     */
    print(
        modules: ReadonlyMap<string, string>,
        link: Link,
        alias: Alias,
    ): string | undefined {
        /**
         * Write some imports.
         *
         * @param addresses - The imports.
         * @returns The part of the map.
         */
        function printImports(addresses: Addresses): Record<string, unknown> {
            return printPart(addresses, link, (address, key) => {
                if (!address) return null;
                // A directory has to stay an address.
                const module = key.endsWith("/") ? undefined : alias(address);
                return module ?? link(address);
            });
        }
        const parts = Object.entries({
            imports: {
                ...printImports(this.#imports),
                ...Object.fromEntries(modules),
            },
            integrity: printPart(this.#integrity, link, (value) => value),
            scopes: printPart(this.#scopes, link, printImports),
        }).filter(([, part]) => Object.keys(part).length > 0);
        return parts.length === 0
            ? undefined
            : JSON.stringify(Object.fromEntries(parts)).replaceAll(
                  "<",
                  String.raw`\u003C`,
              );
    }
}
