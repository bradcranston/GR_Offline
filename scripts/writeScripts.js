// Writes generated scripts to fmscripts/ for the newer generators. Unlike the
// older ones it leaves the clipboard alone: these emit several files at once.
const fs = require("fs");
const path = require("path");

module.exports = (files) => {
  for (const [name, xml] of files) {
    const outPath = path.join(__dirname, "..", "fmscripts", name);
    fs.writeFileSync(outPath, xml);
    console.log(`\x1b[32mWrote fmscripts/${name}\x1b[0m`);
  }
};
