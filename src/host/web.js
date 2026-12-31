import path from 'node:path';
import { homedir } from 'node:os';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { createFilesystemAdapter } from './filesystem.js';
import { createFolderPicker } from './folder-picker.js';
import { createImageAdapter } from './images.js';
import { createFolderCheck, openPrivacySettings } from './folder-check.js';
import { createRecogniser } from './recogniser.js';
import { createIndexSearch, createScreenshotFolder } from './index-search.js';
import { createWhereNow } from './where-now.js';

// A host is everything that differs between the web build and the desktop
// build. `createServer(host)` in ../server.js takes one and knows nothing
// else about the platform it is running on. Adding a target
// means one module here, not edits scattered through calling code.
//
// The contract:
//
//   appRoot                 directory holding public/ and node_modules/
//   paths.collections       parent directory of the collection directories
//   paths.inbox             where dropped and added images are copied
//   loadConfig()            -> shipped defaults merged with saved settings
//   saveSettings(values)    persist settings changed in the app
//   ai                      optional features, or absent; see createServer
//   images                  image decoding and derivation (sharp)
//   filesystem              file access, so tests can stand in for it
//   chooseFolder            native window for choosing a folder, or with
//                           `many` several folders or images, where there
//                           is one
//   folderCheck             asks the system about a folder from outside the app,
//                           or null where nothing asks
//   openPrivacySettings     shows where that answer can be changed
//   recognise               reads images on this computer, or null
//   index                   asks this computer's search index where images
//                           are, or null
//   whereNow                where files with these numbers on their disk are
//                           now, or null
//   screenshotFolder        where screenshots are saved, or null
//   capabilities            what the frontend may offer, sent in /api/state
//
// Paths resolve against the working directory, so `npm start` from the
// project root keeps the library and settings in ./collections/.

const APP_ROOT = path.resolve(import.meta.dirname, '../..');
const SETTINGS = path.resolve('collections', 'settings.json');
const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; } };

export function createWebHost() {
  const folderCheck = createFolderCheck();
  return {
    appRoot: APP_ROOT,

    paths: {
      collections: path.resolve('collections'),
      config: path.resolve('config/config.json'),
      // Where dropped images are saved. Settings can point it elsewhere.
      inbox: path.join(homedir(), 'Pictures', 'Kiyoku Inbox'),
    },

    // config/config.json holds the shipped defaults. What you change in
    // Settings is saved next to your library, so it never shows up as a
    // change to the repository.
    loadConfig() {
      const defaults = JSON.parse(readFileSync(path.resolve('config/config.json'), 'utf8'));
      return { ...defaults, ...readJson(SETTINGS) };
    },

    saveSettings(values) {
      mkdirSync(path.dirname(SETTINGS), { recursive: true });
      writeFileSync(`${SETTINGS}.tmp`, `${JSON.stringify({ ...readJson(SETTINGS), ...values }, null, 2)}\n`);
      renameSync(`${SETTINGS}.tmp`, SETTINGS);
    },

    images: createImageAdapter(),
    filesystem: createFilesystemAdapter(),
    chooseFolder: createFolderPicker(),
    folderCheck,
    openPrivacySettings: folderCheck && openPrivacySettings,
    recognise: createRecogniser(),
    index: createIndexSearch(),
    whereNow: createWhereNow(),
    screenshotFolder: createScreenshotFolder(),

    // Everything the desktop build will add. The frontend reads these from
    // /api/state and hides what is not offered, so there is no
    // build-time branching in public/ and no second copy of any view.
    capabilities: {
      revealInFinder: false,
      dragOut: false,
      finderTags: false,
      trash: false,
    },
  };
}
