<img src=".github/images/mark.svg" width="64" height="64" alt="">

# Kiyoku

**The intelligent image library for Mac.**

Bring thousands of images together in one beautiful, searchable library, without moving a single file.

Kiyoku is built for designers, photographers and anyone who works with images. Connect your existing folders, explore your collection, gather inspiration and organise references for your next project.

[Website](https://kiyoku.app/) · [Features](https://kiyoku.app/features/) · [Run locally for free](#run-locally-for-free)

![Kiyoku with 32 images in a grid. The Library panel on the left lists the collections, and search runs along the top.](.github/images/library.webp)

## Designed for visual work

- **Intelligent search.** Search across filenames, colours, tags, annotations and text within images.
- **Automatic recognition.** Use Apple's on-device intelligence to recognise people, screenshots and text. Needs a Mac.
- **Collections.** Gather references, create mood boards and organise images around projects.
- **Annotations.** Pin notes to individual details within an image and add creative briefs to collections.
- **Advanced filters.** Combine dimensions, orientation, colour, format, date and folder.
- **Duplicate detection.** Identify identical images and visually similar files.
- **Connected folders.** Automatically discover new images as you save them, without moving your originals.

![An open report cover with two numbered notes. One is open, and the Details panel lists both.](.github/images/notes.webp)

## Run locally for free

We're making the core of Kiyoku available for everyone to use, free of charge. Run it locally in your browser, with no account or API key required.

Requires [Node.js](https://nodejs.org/) 22.12 or later.

```sh
git clone https://github.com/MetaHeavies/kiyoku.git
cd kiyoku
npm install
npm start
```

Open <http://localhost:3000> and connect your folders. The [guide](GUIDE.md) explains everything the app does.

Prefer to skip the setup? A Mac app is coming soon.

### Does it need a Mac?

No. The free version runs on Mac and Linux. We haven't tested it on Windows. These parts use macOS, and Kiyoku leaves them out elsewhere:

| | Mac | Linux |
| --- | --- | --- |
| Library, collections, annotations, filters and duplicates | Yes | Yes |
| Search by filename, colour, tag and annotation | Yes | Yes |
| Recognising people, screenshots and text in images | Yes | No |
| Finding your images and following files that move | Yes | No |
| iPhone photos (HEIC) | Yes | No |
| Adding a folder | Folder picker | Type its path |

## MCP support

Connect Kiyoku to compatible AI agents using the Model Context Protocol. Give agents access to your collections, creative briefs and annotations, or let them search your library and assemble new collections.

Access is optional and disabled by default. [Set it up](GUIDE.md#let-your-agent-read-your-collections).

## Privacy and data

Your library is stored locally. Your original files remain untouched, and you can export your library data as CSV or JSON at any time. External AI agents may share accessed content with their providers.

## Development

```sh
npm test
npx playwright install chromium    # once
npm run test:browser
```

See [Contributing](CONTRIBUTING.md) for development guidelines and reporting issues.

## Pictures

The photographs in the pictures above are from Unsplash: [boots and clothes](https://unsplash.com/photos/Nv4QHkTVEaI) by NordWood Themes, [a lit laptop](https://unsplash.com/photos/Bd7gNnWJBkU) by Andras Vas, [a desk by a window](https://unsplash.com/photos/6xzZ0DvTtK8) by Martin Katler and [hands typing](https://unsplash.com/photos/npxXWgQ33ZQ) by Glenn Carstens-Peters. They keep the Unsplash licence. The other images were drawn for Kiyoku.

## Licence

Kiyoku is source available under the [Functional Source License](LICENSE) (FSL-1.1-MIT). Free for personal and commercial use, subject to the licence's restrictions on competing products and services.
