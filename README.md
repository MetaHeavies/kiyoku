# Kiyoku

**The intelligent image library for Mac.**

Bring thousands of images together in one beautiful, searchable library. Browse your existing folders, collect references for a mood board and give your AI agent a visual brief.

**[Run Kiyoku locally for free](#run-kiyoku-locally)** with Node.js and your browser. No account or API key required. Prefer to skip the setup? A paid, ready-to-use Mac app is on its way.

![Kiyoku with 32 images in a grid. The Library panel on the left lists the collections, and search runs along the top.](.github/images/library.webp)

## Designed for visual work

- **Connected folders.** Browse images from different projects in one grid. New images appear as you save them. Your originals stay where they are.
- **Intelligent search.** Search by colour, filename, tags or notes. On a Mac, Kiyoku also recognises people and screenshots and reads the words inside images, all on your device.
- **Mood boards.** Gather references into a collection, find similar images and add a brief. Pin notes to the details that matter, from a type treatment to a particular crop.
- **[Put your mood boards to work](#let-your-agent-read-your-collections).** Let a compatible AI agent read your collections, briefs and notes through MCP, or search your library and create collections for you. Both are off by default.

## Run Kiyoku locally

You need [Node.js](https://nodejs.org/) 22.12 or later. Clone this repository or download and extract the ZIP. In the project folder, run:

```sh
npm install
npm start
```

Open <http://localhost:3000>. To use another port, start it with `PORT=3001 npm start`.

## Using Kiyoku

- **Add a folder** with the **+** button. On a Mac this opens the system folder picker; elsewhere, type the folder's path in **Settings → Library**. Images are read where they are and the folder is watched, so new images appear as you save them. A card at the top right counts them in. Adding the same folder again just looks in it again. macOS may ask whether the program that started Kiyoku, such as Terminal, can use the folder; everything else keeps working until you answer.
- **Moved your files?** Kiyoku asks about it once, fades those images behind a broken link and lists them under **Missing files** in the Library panel. Choose **Find files**, pick the folder they are in now, and reconnect them with their tags and collections. A drive that is only disconnected shows as **Not connected**, and nothing on it counts as missing.
- **Drop images** anywhere on the page, or use **+ → Add images**. They are copied into an Inbox folder (`~/Pictures/Kiyoku Inbox` by default, changeable in Settings) and appear in the library like any other folder.
- **Search** for anything with the box at the top: what is in the image, a colour, words written in it, a file name. Images that have every word show as you type, best matches first; if none has them all, you see the closest and Kiyoku says so. General words find specific ones: "computer" finds laptops.
- **Shape and order** sit in the search box: press an icon for landscape, portrait or square images, and pick an order under **Sort by**. While you search or have a colour chosen, the order starts as **Relevance**.
- **Filters**, at the end of the search box, narrows by colour, format, folder, date and size. Each one shows in the search box, where you can remove it. Colours are measured from the pixels on your computer.
- **Collections**: the **Library** panel lists them; press **Library** at the top left to show or hide it. Rest the pointer on one and press its three dots to rename or delete it. A double click renames it too. **Find similar images**, in the same menu, shows images that may belong in it, all chosen: let go of the ones that don't fit and add the rest. The ones you leave out are not suggested for it again. Deleting a collection leaves its images alone. Drag an image onto a collection to add it, or onto another image and the two gather into a stack; name it and it goes into the Library. Drag more images onto the stack first if you like. The X or `Esc` puts them back. For many at once, choose **Select images** (or press `D`), pick images by clicking or dragging, then **Add to collection**. In an open image, **Save** puts it in the collection you used last. Choose a row to see just that collection. The rows at the top, **All images**, **Near-duplicates** and **Marked for deletion**, are Kiyoku’s own: they fill themselves and are always there.
- **Say what a collection is for**: **Add brief**, in the same menu, holds a few words about it. `Enter` saves, and the brief goes with the export.
- **Look closer**: click an image to select it and see its details in the **Details** panel, which the button at the top right shows; double-click, or press `Enter`, to open it. On a touch screen, one tap opens it. The buttons at each end of the top bar show and hide the two panels, and both step aside when the window is narrow.
- **Notes**: press **Add note** in **Details** or on an open image, or `N`, and click the spot it is about. `Enter` saves. Click a number to read, change or delete its note, or drag it to move it. Images with notes have a small mark in the grid, search finds their words, and **Details** lists them.
- **Quick information**: point at an image and press its three-dot button.
- **Marking for deletion** (from an image's three-dot button, Select, or Details) gathers images you want gone. Rest the pointer on **Marked for deletion** in the Library panel and press its three dots to remove them all, or select some of them there. **Remove from library** takes them out of Kiyoku, with an Undo. Original files are never deleted.

![An open report cover with two numbered notes. One is open, and the Details panel lists both.](.github/images/notes.webp)

Keyboard: `/` focuses search, `D` toggles select mode, `N` adds a note to an open image, arrow keys move between images and through an open one, `Enter` opens the selected one, `Escape` closes things.

## On-device recognition on Mac

Kiyoku uses the recognition built into macOS to read the text in each image and to tag screenshots and people. It starts by itself, needs no key and sends nothing anywhere.

- **Search for words inside images.** "invoice" finds a screenshot with that word in it. **Details → Text in this image** shows and copies the text.
- **Your tags win.** What the Mac found shows only for images without tags of their own.
- **What is kept.** The text stays in your library folder and can include anything visible in a screenshot. Turn reading off in **Settings → Library**.

It is a good guess, not a perfect one.

## Let your agent read your collections

Kiyoku supports the Model Context Protocol (MCP). Give a compatible agent a collection of references and it can use the images, the brief and your notes to guide its work.

1. Switch on **Settings → Library → Let agents read collections**. It is off until you do.
2. Copy the address shown there, and add it to your agent as an MCP server of the HTTP type. The agent has to run on this computer, and Kiyoku has to be running. Many agents take a setting like this:

   ```json
   {
     "mcpServers": {
       "kiyoku": { "type": "http", "url": "http://localhost:3000/mcp" }
     }
   }
   ```

3. Try a prompt like one of these. Use the name of a collection in your library.

> Read my “End of year report” collection. Use the brief and my notes to propose a layout for the opening spread of our year in review.

> Find posters with big type in my library and put the best ones in a new collection called “Type for the report”.

> Use my “Editorial” collection to design a homepage for the studio. Pay attention to the typography, image crops and spacing.

![The collection End of year report, with twelve images of posters, charts and colors.](.github/images/collection.webp)

An agent can list collections, open one and look at its images. To let it work with your whole library, also switch on **Let agents search your library and create collections**. It can then find images by words or dates, look at any of them, and make a new collection. Without that switch, images outside a collection stay hidden. An agent can't change or delete anything that is already there, write a brief, or learn where your files are. It gets a smaller copy of an image, without camera details. What it opens is sent to the company that runs it.

## Your data

Everything Kiyoku knows lives in `collections/` in this folder, which is never committed:

- `collections/default/`: the library (image records, thumbnails, descriptions, attributes, collections)
- `collections/settings.json`: what you changed in Settings

Kiyoku never changes, moves or deletes your original files. **Settings → Data** exports everything, including the text found in images, as CSV or JSON, finds exact duplicates, and can clear the library to start over.

## Develop

```sh
npm test                           # unit and server tests
npx playwright install chromium    # once
npm run test:browser               # the app in a real browser, including motion checks
```

How it fits together:

- `entries/web.js` starts the app, and `src/serve.js` runs it until it is told to stop.
- `src/server.js` holds the HTTP API, and `src/store.js` the library on disk: atomic JSON documents with a manifest.
- `src/sources.js` reads and watches folders. `src/assets.js` and `src/host/image-worker.js` make thumbnails, measure colours and hash images for duplicates.
- `src/missing.js` finds files that moved, by exact content, and reconnects them. `src/host/drives.js` lists the connected drives.
- `src/access.js` asks macOS about a folder before anything opens it, and `src/read.js` reads images on this computer through `src/host/recogniser.js`.
- `src/page.js` fills the named places in `public/index.html` that a plug-in may add to. `createServer` in `src/server.js` takes one as `host.ai`.
- `public/` is the app. It is plain HTML, CSS and JavaScript with no build step.

Found a problem or have an idea? See [CONTRIBUTING.md](CONTRIBUTING.md).

## Pictures

The photographs in the pictures above are from Unsplash: [boots and clothes](https://unsplash.com/photos/Nv4QHkTVEaI) by NordWood Themes, [a lit laptop](https://unsplash.com/photos/Bd7gNnWJBkU) by Andras Vas, [a desk by a window](https://unsplash.com/photos/6xzZ0DvTtK8) by Martin Katler and [hands typing](https://unsplash.com/photos/npxXWgQ33ZQ) by Glenn Carstens-Peters. They keep the Unsplash licence. The other images were drawn for Kiyoku.

## Licence

Kiyoku is source available under the [Functional Source License](LICENSE) (FSL-1.1-MIT). You can use it for free, at work too, and you can read, change and share the code. You can't use it to sell a product or service that competes with Kiyoku. Two years after a version comes out, that version is also available under the MIT licence.
