# Using Kiyoku

Everything the app does, in detail. To install it, see the [README](README.md#run-locally-for-free).

## The library

- **Add images** with **+ Add**, or on the first screen. There are three ways:
  - **Find images automatically** (Mac only). Kiyoku asks the Mac's own search index which folders hold images, so no folder is opened for it. Then you choose which folders to add. Desktop, Downloads, Pictures and the folder for screenshots are already switched on. Folders elsewhere are off, listed under the Mac or the drive they are on. Each says how much of it is already in Kiyoku, and what share another folder also has. A folder with nothing new has no switch. Folders named "Ready to Delete" or "Trash" and Time Machine drives are left out.
  - **Add folders**. Kiyoku reads the images where they are and watches the folder, so new ones appear as you save them. Adding a folder again just looks in it again. Off a Mac, you type the folder's path in **Settings → Library**.
  - **Add individual images**. On a Mac they stay where they are too, and the rest of their folder is left alone. To add the rest later, choose **Add all images** beside the folder in **Settings → Library**. Off a Mac they are copied into the Inbox.

  A card at the top right counts the images in. macOS may ask whether the program that started Kiyoku, such as Terminal, can use a folder. Everything else keeps working until you answer.
- **What is left out.** Code projects and websites, apps and their files, caches, hidden folders and backups. A folder you choose yourself is always read.
- **iPhone photos** (HEIC) work on a Mac. They are converted when you open one, and nothing of that is kept.
- **Moved your files?** On a Mac, Kiyoku looks for them itself: on the same disk, in the Mac's search index, and on drives that are plugged in. It says where they went, and their tags and collections stay. If the folder they are in is new to your library, it asks once whether to add the other images in it. Files on another computer, or that Kiyoku can't find, it asks about once, fading those images behind a broken link and listing them under **Missing files** in the Library panel. Choose **Find files**, pick the folder they are in now, and reconnect them with their tags and collections. A drive that is only disconnected shows as **Not connected**, and nothing on it counts as missing.
- **No duplicates.** The same image is added once, however many folders hold a copy of it. Images are compared by content, so another file name makes no difference. Nothing happens to the copies. If the first file goes, or its drive isn’t connected, Kiyoku shows a copy instead and keeps your tags, notes and collections.
- **Drop images** anywhere on the page. They are copied into an Inbox folder (`~/Pictures/Kiyoku Inbox` by default, changeable in Settings) and appear in the library like any other folder.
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

3. Try a prompt like one of these. Use the name of a collection in your library. The third one needs the second switch, described below.

> Turn my “Editorial” collection into a shot list for the photographer. Use my notes for the crops and the brief for the mood.

> Read my “End of year report” collection and tell me what is missing from it.

> Look at my “End of year report” collection, then search my library for more with the same calm. Put them in a new collection so I can choose.

![The collection End of year report, with twelve images of posters, charts and colors.](.github/images/collection.webp)

An agent can list collections, open one and look at its images. To let it work with your whole library, also switch on **Let agents search your library and create collections**. It can then find images by words or dates, look at any of them, and make a new collection. Without that switch, images outside a collection stay hidden. An agent can't change or delete anything that is already there, write a brief, or learn where your files are. It gets a smaller copy of an image, without camera details. What it opens is sent to the company that runs it.

## Your data

Everything Kiyoku knows lives in `collections/` in this folder, which is never committed:

- `collections/default/`: the library (image records, thumbnails, descriptions, attributes, collections)
- `collections/settings.json`: what you changed in Settings

Kiyoku never changes, moves or deletes your original files, and keeps no copies of them, only small previews. Images you drop on the page are the exception: they have no folder yet, so they are saved in the Inbox folder. **Settings → Data** exports everything, including the text found in images, as CSV or JSON, finds exact duplicates, and can clear the library to start over.

## How the code fits together

- `entries/web.js` starts the app, and `src/serve.js` runs it until it is told to stop.
- `src/server.js` holds the HTTP API, and `src/store.js` the library on disk: atomic JSON documents with a manifest.
- `src/sources.js` reads and watches folders. `src/assets.js` and `src/host/image-worker.js` make thumbnails, measure colours and hash images for duplicates.
- `src/find-images.js` turns the answer of the search index into a short list of folders, and `src/rules.js` says what is left out.
- `src/follow.js` looks for files that moved by itself. `src/missing.js` finds them in a folder, by exact content, and reconnects them. `src/host/drives.js` lists the connected drives.
- `src/access.js` asks macOS about a folder before anything opens it, and `src/read.js` reads images on this computer through `src/host/recogniser.js`.
- `src/page.js` fills the named places in `public/index.html` that a plug-in may add to. `createServer` in `src/server.js` takes one as `host.ai`.
- `public/` is the app. It is plain HTML, CSS and JavaScript with no build step.
