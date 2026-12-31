import { describe, expect, it } from "vitest";

import { addStart } from "./start.js";

describe("the start of a script", () => {
    it.each([
        '"use strict"',
        '"use strict"; /(?i:a)/',
        "'use strict';f()",
        '/**/ // "a"\n"use strict" // b\nf()',
        '"x" ; \'b\'\n"use strict"\n!f()',
        '"use strict"\n++a',
        '<!-- a\n"use strict"\ninπ()',
        '\n--> a\n"use strict"\nf()',
        '"use strict"\nin\\u03c0()',
        '#!/bin/node\n"use strict"\nf()',
        String.raw`"\n";"use strict"`,
    ])("keeps strict mode on: %s", (code) => {
        expect.hasAssertions();
        expect(addStart(code, "a();")).toContain('"use strict";a();');
    });

    it.each([
        "f()",
        '"a".b();"use strict"',
        '"use strict".length',
        '"use strict"\n.length',
        '"use strict" /**/ / 2',
        '// "use strict"\nf()',
        '/* "use strict" */',
        ';"use strict"',
        String.raw`"use\x20strict"`,
        '"a","use strict"',
    ])("does not turn strict mode on: %s", (code) => {
        expect.hasAssertions();
        expect(addStart(code, "a();")).toBe(`a();${code}`);
    });

    it("leaves a #! line first", () => {
        expect.hasAssertions();
        expect(addStart("#!/bin/env node\nf()", "a();")).toBe(
            "#!/bin/env node\na();f()",
        );
    });
});
