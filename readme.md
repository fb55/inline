# inline

Turn a web page into one HTML file, with its images, stylesheets and scripts inside.

```sh
npm install inline
```

```js
import { writeFile } from "node:fs/promises";

import { inline } from "inline";

const { html, failures } = await inline("https://example.com/");
await writeFile("example.html", html);
```

`inline` changes only the tags that load something. The rest of the page is copied as it is, so the result parses to the same document. It needs Node.js 22.19 or later, and no browser.

## API

### `inline(address, options?)`

Loads a page, by its `http:`, `https:` or `file:` address, and returns a promise for an object:

- `html`: the page. Write it as UTF-8; a `<meta charset>` that says something else is changed.
- `failures`: what could not be loaded, each with its `address`, `kind` and `error`. These resources are still links in the page.

If you have the page already, pass it as `html`. The address is then only what relative addresses resolve against:

```js
const { html } = await inline("https://example.com/post/", { html: source });
```

For a file, use its address: `pathToFileURL("page.html")` from `node:url`.

### `new InlineStream(address, options?)`

The same as a web `TransformStream`. It takes bytes or strings, and writes UTF-8:

```js
import { InlineStream } from "inline";

const response = await fetch("https://example.com/");
const page = response.body.pipeThrough(new InlineStream(response.url));
```

`failures` is a property of the stream.

### Options

| Option       | Default             |                                                                                                                                                                 |
| ------------ | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `html`       |                     | The page, as a string or bytes. Only for `inline`.                                                                                                              |
| `charset`    |                     | The encoding of the page that its `Content-Type` names, if you pass bytes. Without it, inline looks for a byte order mark and `<meta charset>`, as browsers do. |
| `kinds`      | all                 | What to inline: `"image"`, `"script"`, `"style"`.                                                                                                               |
| `timeout`    | `30_000`            | The milliseconds a resource may take.                                                                                                                           |
| `signal`     |                     | An `AbortSignal`. When it aborts, inline stops loading and rejects. To end a stream that waits for input, give it to `pipeThrough` too.                         |
| `dispatcher` | undici's global one | An [undici](https://undici.nodejs.org) dispatcher, for example a `ProxyAgent`.                                                                                  |

## What happens to what

- **Scripts** become the text of their element. With `defer`, `async` or `onload`, which have no effect on text, the script becomes a `data:` address instead, so it still runs at the same time. Text that contains `</script` does so too. `document.currentScript.src` stays the address the script came from.
- **Stylesheets** become `<style>` elements and keep their `media`. Alternate and disabled stylesheets stay `<link>` elements with a `data:` address.
- **Images** become `data:` addresses, percent-encoded or as base64, whichever is shorter.
- A resource that does not match its `integrity` attribute is not inlined.

## Good to know

Inlining a page requests every address the page names, from the machine inline runs on. A page from a `file:` address may use any file the process can read; other pages may not use files. Do not inline pages you do not trust on a server that can reach things they should not.

---

License: BSD-2-Clause
