// The files of a commit or tree, read from git without a checkout, for the checks that judge what a commit would
// publish (tools/check_private.mjs --tree, tools/release/scan_public_tree.mjs, tools/release/check_links.mjs).
import { execFileSync } from "node:child_process";

const git = (top, args, input) => execFileSync("git", args, { cwd: top, input, maxBuffer: 1 << 30 });

/** The paths of `treeish` with their blob ids: [{ name, object }]. Submodules are left out. */
export function listTree(top, treeish) {
  return git(top, ["ls-tree", "-r", "-z", "--full-tree", treeish])
    .toString()
    .split("\0")
    .filter(Boolean)
    .map((entry) => {
      const [meta, name] = entry.split("\t");
      const [, type, object] = meta.split(" ");
      return { name, type, object };
    })
    .filter((entry) => entry.type === "blob")
    .map(({ name, object }) => ({ name, object }));
}

/** Every file of `treeish` with its bytes: [{ name, bytes }]. A symbolic link's bytes are its target. */
export function filesOfTree(top, treeish) {
  const entries = listTree(top, treeish);
  if (!entries.length) return [];
  // one cat-file for every blob: each answer is "<id> blob <size>\n<bytes>\n"
  const output = git(top, ["cat-file", "--batch"], entries.map((entry) => entry.object).join("\n") + "\n");
  let at = 0;
  return entries.map(({ name }) => {
    const headerEnd = output.indexOf(10, at);
    const size = Number(output.subarray(at, headerEnd).toString().split(" ")[2]);
    const bytes = output.subarray(headerEnd + 1, headerEnd + 1 + size);
    at = headerEnd + 1 + size + 1;
    return { name, bytes };
  });
}
