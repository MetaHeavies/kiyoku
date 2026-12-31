import path from 'node:path';

// What never holds someone's own pictures and can hold thousands of files.
// One list for finding folders, scanning them and looking for moved files.
// It skips what is inside a chosen folder, never the chosen folder itself.
const FOLDERS = new Set(['node_modules', 'bower_components', 'deriveddata', 'pods', 'site-packages', 'venv', '__pycache__', 'cache', 'caches', 'backups.backupdb']);
// How newer backup drives name each backup.
const BACKUP = /^\d{4}-\d{2}-\d{2}-\d{6}\.(previous|backup|inprogress|interrupted)$/;
// Where people and tidying apps put what they are about to throw away.
const LEAVING = /^[\W_]*(((ready|marked|images|files|old)[\W_]+)?to[\W_]+(be[\W_]+)?deleted?|trash)[\W_]*$/i;
const PACKAGES = /\.(app|photoslibrary|photolibrary|aplibrary|xcassets|xcodeproj|framework|bundle|plugin|fcpbundle|imovielibrary|logicx|band|sketch|key|pages|numbers|rtfd|lrdata|lrlibrary|cocatalog)$/i;
// Files only a code project or a website has. Git is not one: people keep
// their design work in it too.
export const PROJECT_FILES = ['package.json', 'Cargo.toml', 'composer.json', 'pyproject.toml', 'requirements.txt', 'go.mod', 'Gemfile', 'Podfile', 'wp-config.php', 'wp-content', 'project.godot', 'index.html'];
const PROJECT = new Set(PROJECT_FILES);

export function passedOver(place) {
  const name = path.basename(place);
  return name.startsWith('.') || FOLDERS.has(name.toLowerCase()) || PACKAGES.test(name) || BACKUP.test(name) || LEAVING.test(name) || /\/Users\/[^/]+\/Library$/.test(place);
}
export const isProject = (names) => names.some((name) => PROJECT.has(name));
