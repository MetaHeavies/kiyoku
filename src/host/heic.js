import { execFile } from 'node:child_process';

// iPhone photos. The image package cannot read them and browsers cannot all
// show them; macOS can, and turns them the right way up while converting.
export const isHeic = (metadata) => metadata.format === 'heif' && metadata.compression === 'hevc';
export const toJpeg = (input, output) => new Promise((resolve, reject) => {
  execFile('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', input, '--out', output], { timeout: 20000 }, (error) => (error ? reject(new Error('This HEIC image could not be read.')) : resolve()));
});
