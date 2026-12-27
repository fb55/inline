# inline

inline all images, stylesheets and scripts of a webpage.

This is a (partial) port of [`remy/node-inliner`](https://github.com/remy/inliner) to my [`htmlparser2`](http://npm.im/htmlparser2) module.

#### installation

    npm i inline

#### usage

```js
import { writeFileSync } from "node:fs";

import Inline from "inline";

const url = "https://feedic.com/";
const response = await fetch(url);

const inline = new Inline(
    url,
    {
        // Default options:
        images: true, // Inline images
        scripts: true, // Inline scripts
        stylesheets: true, // Inline stylesheets
    },
    (err, data) => {
        if (err) throw err;
        writeFileSync("index.html", data);
    },
);
inline.end(await response.text());
```

`inline` is an ES module. On Node.js 20.x from 20.19, 22.x from 22.12, and every major version from 23, `require("inline")` also returns the class.

#### todo

`inline` currently doesn't minify inlined scripts & stylesheets, and also doesn't support gzip compressed sources. At least support for gzip compression is planned.

---

License: BSD-2-Clause
