// What the host accepts. Cloudflare Pages refuses a file over 25 MiB, and a deployment of more than 20,000 files.
import { fault, note } from '../findings.mjs';

const LARGEST_FILE_BYTES = 25 * 1024 * 1024;
const MOST_FILES = 20000;

export const hostLimits = {
  name: 'files',
  check(app) {
    const files = app.files();
    const faults = files
      .filter(file => app.size(file) > LARGEST_FILE_BYTES)
      .map(file => fault(`${file} is ${app.size(file)} bytes: the host accepts ${LARGEST_FILE_BYTES} (25 MiB)`));
    if (files.length > MOST_FILES) {
      faults.push(fault(`${files.length} files: the host accepts ${MOST_FILES}`));
    }
    return faults.length ? faults : [note(`${files.length} files, none over 25 MiB`)];
  },
};
