// The folder being checked. Rules name files the way the app does: relative to the folder, with forward slashes.
import fs from 'node:fs';
import path from 'node:path';

// A file that is there and cannot be read as what it should be. The gate reports it as a fault.
export class UnreadableFile extends Error {}

export class AppFolder {
  constructor(root) {
    this.root = root;
  }

  #resolve(file) {
    return path.join(this.root, ...file.split('/'));
  }

  isFile(file) {
    return fs.statSync(this.#resolve(file), { throwIfNoEntry: false })?.isFile() ?? false;
  }

  text(file) {
    return fs.readFileSync(this.#resolve(file), 'utf8');
  }

  json(file) {
    try {
      return JSON.parse(this.text(file));
    } catch (error) {
      throw new UnreadableFile(`${file} is not JSON: ${error.message}`);
    }
  }

  bytes(file) {
    return fs.readFileSync(this.#resolve(file));
  }

  size(file) {
    return fs.statSync(this.#resolve(file)).size;
  }

  // Every file under the folder, sorted.
  files() {
    const found = [];
    const walk = folder => {
      for (const entry of fs.readdirSync(this.#resolve(folder), { withFileTypes: true })) {
        const file = folder ? `${folder}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walk(file);
        else found.push(file);
      }
    };
    walk('');
    return found.sort();
  }

  // The files that sit in the folder itself and end with the extension, sorted.
  filesAtTheTop(extension) {
    return this.files().filter(file => !file.includes('/') && file.endsWith(extension));
  }
}
