// Lets a test import the app's own modules on the test computer's Node 18 as well: they are ES modules named .js with no
// package.json above them, as browsers load them, and a Node older than 22 reads such a file as CommonJS. A test
// imports this file first, then the app's modules with import(), which resolves after the hook is in place.
import { register } from 'node:module';

register('./app_module_format.mjs', import.meta.url);
