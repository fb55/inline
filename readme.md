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

What is inside works without a network. Frames, audio and video (unless you ask for them), what scripts load while they run, and what `failures` lists still need one. `inline` changes the tags that load or link to something and declares UTF-8; the rest of the page is copied as it is. By default, if something is inlined or a script or style changes, it also drops every [content security policy](#what-happens-to-what) in a `<meta>`, as that may block what is inside. If you pass a page as a string without a `<meta charset>`, add one that says UTF-8 before you save it. It needs Node.js 22.19 or later, and no browser.

## Command

```sh
npm install --global inline
inline https://example.com/ -o example.html
```

It takes an address or the path of a file, and writes to the standard output without `-o`. What could not be loaded is listed on the standard error; with `--strict`, that is an error. Content security policies that were removed are listed there too; `--keep-policies` keeps them. If you save a page from a file in another directory, `--absolute-links` keeps its links to the files next to it. `inline --help` lists the other options. A page that is a file can bring in every file you can read, so only pass files you trust.

## API

### `inline(address, options?)`

Loads a page, by its `http:`, `https:` or `file:` address, and returns a promise for an object:

- `html`: the page. Write it as UTF-8; a `<meta charset>` that says something else is changed.
- `failures`: what could not be loaded, each with its `address`, `kind` and `error`. These resources are still links in the page.
- `removedPolicies`: the text of each content security policy that was removed.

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

`failures` and `removedPolicies` are properties of the stream. The import map has to come before the first script that may need it, so the stream holds output from the first such script `inline` recognizes, or from its enclosing `<template>`, until the end of the page. It also waits for a recognized module that imports nothing. A module whose `src` is already a `data:` URL can pass through earlier, even when it imports nothing. A classic script in which `inline` finds an `import()`, or which it can't parse, counts too, unless it is in a plain `<template>`, or has `defer` without `async` and a `src` that is not a `file:` address. After a content security policy in a `<meta>`, it does too, unless you set `keepPolicies`. Before the first such script, each `<template>` waits for its own end, so a page in one big shadow root comes all at once.

### Options

| Option          | Default                               |                                                                                                                                                                                                  |
| --------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `html`          |                                       | The page, as a string or bytes. Only for `inline`.                                                                                                                                               |
| `charset`       |                                       | The encoding of the page that its `Content-Type` names, if you pass bytes. Without it, inline looks for a byte order mark and `<meta charset>`, as browsers do.                                  |
| `kinds`         | all but `"media"`                     | What to inline: `"font"`, `"image"`, `"media"` (audio, video and `<track>`), `"script"`, `"style"`.                                                                                              |
| `srcset`        | `"largest"`                           | Which images of a `srcset` to inline: `"largest"` for the one with the largest width or density, or `"all"`.                                                                                     |
| `absoluteLinks` | `true`, but `false` for `file:` pages | Whether links that stay in the page become full addresses.                                                                                                                                       |
| `keepPolicies`  | `false`                               | Whether each content security policy in a `<meta>` stays, also if it blocks what is inlined.                                                                                                     |
| `allow`         | everything                            | `(address, { kind }) => boolean`, or a promise for one. Checks the address of each resource, and each redirect that inline follows, before the request. `kind` is one of the kinds, or `"page"`. |
| `files`         | for `file:` pages                     | Whether what the page uses may be at `file:` addresses.                                                                                                                                          |
| `load`          |                                       | `(address, { kind, signal }) => Response`, or a promise for one. Answers in place of a request or a file. Return `undefined` to let inline load the address.                                     |
| `maxSize`       | 100 MiB                               | The most bytes a resource may have, after decompression.                                                                                                                                         |
| `maxTotalSize`  | 256 MiB                               | The most bytes all resources may have together, counting each use.                                                                                                                               |
| `strict`        | `false`                               | Reject if a resource cannot be inlined, instead of leaving a link.                                                                                                                               |
| `timeout`       | `30_000`                              | The milliseconds a resource may take.                                                                                                                                                            |
| `signal`        |                                       | An `AbortSignal`. When it aborts, inline stops loading and rejects. To end a stream that waits for input, give it to `pipeThrough` too.                                                          |
| `dispatcher`    | undici's global one                   | An [undici](https://undici.nodejs.org) dispatcher, for example a `ProxyAgent`.                                                                                                                   |

## What happens to what

- **Scripts** become the text of their element. With `defer`, `async` or `onload`, which have no effect on text, the script becomes a `data:` address instead, so it still runs at the same time. Text that contains `</script` does so too. `document.currentScript.src` stays the address the script came from, or with `absoluteLinks: false`, moves with the result, unless the script is from another server.
- **Modules** go into one import map before the first module or importer that `inline` recognizes, or before its enclosing `<template>`, each as a `data:` address, with everything they import by a written-out address. They run once each, in the same order, and `import.meta.url` stays the address they came from. With `absoluteLinks: false`, which is the default for a page that is a file, it moves with the result in the same way. In a page that is a file, a relative `import()` in an external classic script resolves against the address of the page at that moment, unless the import map has the module: going to another directory with `history.pushState()` first can change which module loads. Only a function that a cycle of imports calls before its module has run sees a `data:` address. The address of an `import()` that is put together while the script runs stays as it is; a relative one can fail inside an inlined script. An `import()` made from a string, as with `new Function()`, or in a script whose address was already a `data:` one, can run before the import map; a later module with the same address can then fail offline, too. Inside a module, `import.meta.resolve` can fail too, and such an `import()` of a name ignores the scopes of the import map, so it can load another version or fail. If the import map of the page changes an address twice, an `import()` in an external classic script may load the wrong file.
- **Stylesheets** become `<style>` elements and keep their `media`. Alternate and disabled stylesheets stay `<link>` elements with a `data:` address.
- **`@import`** gets the stylesheet as a `data:` address. Its `layer`, `supports` and media list stay as they are.
- **`url()` and `image-set()`** in stylesheets, `<style>` elements and `style` attributes get their images and fonts. Each address resolves against the stylesheet it is written in. For an unregistered custom property, browsers resolve a relative address against the stylesheet with the `var()`. If the two are in different directories, inline can miss the file or take a wrong one. If a font comes in several formats, inline stops at the first that it can load and that every current browser reads.
- **Images** become `data:` addresses, percent-encoded or as base64, whichever is shorter.
- **`srcset`** keeps the image with the largest width or density, and its size in the layout. With `srcset: "all"` it keeps all of them. In a `<picture>`, every `<source>` that a current browser may choose is inlined, and what comes after one that every browser chooses stays a link.
- **Icons, `poster`, `background`, `<input type="image">`** and `<image>` and `<feImage>` in an SVG image of the page are inlined like other images.
- **`<use>`** of an element in another SVG file gets a copy of that element, with all it refers to in the file, at the end of the page, as browsers don't accept `data:` addresses there. The stylesheets and classes of the file stay out, as Firefox and Safari ignore its stylesheets too; `style` attributes stay, and so does the text of `<title>` and `<desc>`. Like browsers, inline only takes files from the origin of the page. A file that needs other files stays a link.
- **Audio and video**, with their `<track>`, stay links unless `kinds` has `"media"`, as they are often large. HLS playlists stay links so the player can resolve their segments.
- **Preloads** of what is inlined go, unless they have an `onload` or `onerror`, which may do more. Those stay and get their file, except with an `imagesrcset`, which stays links.
- A **content security policy** in a `<meta>` goes if something is inlined or a script or style of the page changes, as it allows the places that the page loaded from, not the page itself. `removedPolicies` lists it, so that you can send one that fits the result. With `keepPolicies`, it stays; this suits one that only limits connections, for example.
- **Links** that stay, to other pages or to what is not inlined, become full addresses, so that they work wherever the result is. Links to parts of the page keep only their fragment, and the `<base>` address goes. The text of a frame, in `srcdoc`, gets one of its own. Forms without an address send their data to that of the page. In a page that is a file, links stay relative, except to another drive and in a stylesheet that becomes a `data:` address; `absoluteLinks` changes that.
- A resource that does not match its `integrity` attribute is not inlined.

## What it leaves out

- inline does not run the scripts of a page. It follows the imports of modules, but whatever else scripts load while they run stays on the web: data, chunks of classic bundles, images in attributes such as `data-src`. To save such a page as it looks after its scripts ran, use a tool with a browser, for example [SingleFile](https://github.com/gildas-lormeau/single-file-cli).
- Pages in an `<iframe>` or `<object>` stay links, and links in a `srcdoc` stay as they are.
- In an `<svg>` of the page, attributes such as `fill` and `filter` keep the addresses of other files; in its styles, such files are inlined. An SVG file is copied as it is.
- A `<base>` counts only for what follows it. HTML asks for it before everything with an address.
- A `<template>` with an import map of its own can still need the network once a script clones it.
- An image that the page uses several times is in the result several times.
- It does not minify anything, and it reads HTML, not XHTML.

## Files from elsewhere

`load` can answer with a [`Response`](https://developer.mozilla.org/en-US/docs/Web/API/Response), for example to read the files of a site that is not online yet:

```js
import { readFile } from "node:fs/promises";

const { html } = await inline("https://example.com/", {
    async load({ origin, pathname }) {
        if (origin !== "https://example.com") return undefined;
        const name = pathname.endsWith("/")
            ? `${pathname}index.html`
            : pathname;
        return new Response(await readFile(`dist${name}`));
    },
});
```

## Pages you do not trust

Inlining a page requests every address the page names, from the machine inline runs on, and puts the answers into the result. If others choose the page, they can use this to read from servers that only your machine can reach. This is what inline does about it, and what it leaves to you:

- A page from the web may not use `file:` addresses. A page that is a file may use any file the process can read. `files` changes both.
- `allow` checks each address, and each redirect that inline follows. It sees names, not the machines they lead to. A `load` or a `dispatcher` that follows redirects itself has to check them itself.
- inline does not know which machines are internal. A `dispatcher` can refuse them once a connection is made and before a request is sent, whatever name led there:

```js
import { BlockList, isIPv6 } from "node:net";

import { inline } from "inline";
import { Agent, buildConnector } from "undici";

const internal = new BlockList();
internal.addSubnet("10.0.0.0", 8);
internal.addSubnet("127.0.0.0", 8);
internal.addSubnet("169.254.0.0", 16);
internal.addSubnet("172.16.0.0", 12);
internal.addSubnet("192.168.0.0", 16);
internal.addAddress("::1", "ipv6");
internal.addSubnet("fc00::", 7, "ipv6");
internal.addSubnet("fe80::", 10, "ipv6");
// Add what else your machine can reach.

const connect = buildConnector({});
const dispatcher = new Agent({
    connect(options, callback) {
        connect(options, (error, socket) => {
            const address = socket?.remoteAddress ?? "";
            if (error) {
                callback(error, null);
            } else if (
                internal.check(address, isIPv6(address) ? "ipv6" : "ipv4")
            ) {
                socket.destroy();
                callback(new Error(`${address} is internal`), null);
            } else {
                callback(null, socket);
            }
        });
    },
});

const { html } = await inline("https://example.com/", { dispatcher });
```

- Scripts of the page end up in the result, also those in attributes such as `onerror`. Show it on an origin of its own, or clean it with an HTML sanitizer.
- `maxSize`, `maxTotalSize`, `timeout` and `signal` limit the work.

---

License: BSD-2-Clause
