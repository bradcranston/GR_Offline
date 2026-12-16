// Joins the scripts of the app-update / conflict work into one snippet, so the
// offline file needs a single paste. Callees first. Run the generators before.
//   node ./scripts/bundle-app-update
const fs = require("fs");
const path = require("path");
const write = require("./writeScripts");

const FILES = ["RefreshScreens", "CheckForUpdate", "OpenAppUpdate", "ResolveConflict", "UploadChanges", "DownloadRoute"];
// --without=OpenAppUpdate,... leaves out scripts the file already has.
const skip = (process.argv.find((a) => a.startsWith("--without=")) || "").replace("--without=", "").split(",");
const scripts = FILES.filter((f) => !skip.includes(f)).map((f) => {
  const xml = fs.readFileSync(path.join(__dirname, "..", "fmscripts", `${f}.xml`), "utf8");
  return xml.slice(xml.indexOf("<Script "), xml.lastIndexOf("</Script>") + "</Script>".length);
});
write([["_AppUpdateBundle.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<fmxmlsnippet type="FMObjectList">\n${scripts.join("\n")}\n</fmxmlsnippet>`]]);
