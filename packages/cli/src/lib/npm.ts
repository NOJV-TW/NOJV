import path from "node:path";

export function npmCommand(): [string, string[]] {
  if (process.platform === "win32") {
    return [
      process.execPath,
      [path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js")],
    ];
  }
  return ["npm", []];
}
