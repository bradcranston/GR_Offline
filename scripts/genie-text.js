// Prints a generated script as the text Genie's fm_stage reads (script.steps), one
// step per line. Installing that way takes a third of what the XML does.
//   node ./scripts/genie-text fmscripts/SaveContact.xml
// A step it doesn't know is an error, never a silent gap. With --lines it numbers the
// steps and marks the ones that have no text form, for comparing with the live script.
const fs = require("fs");

const lines = process.argv.includes("--lines");
const xml = fs.readFileSync(process.argv[2], "utf8");
const unesc = (s) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const calcs = (body) => [...body.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)].map((m) => m[1].replace(/\n/g, " "));
const attr = (body, re) => unesc((body.match(re) || [])[1] || "");

const plain = ["Else", "End If", "Loop", "End Loop", "Open Transaction", "Commit Transaction", "Freeze Window", "New Record/Request"];
const out = [];
for (const [, name, body = ""] of xml.matchAll(/<Step enable="True" id="\d+" name="([^"]+)"(?:\/>|>([\s\S]*?)<\/Step>)/g)) {
  const c = calcs(body);
  if (name === "# (comment)") {
    const text = attr(body, /<Text>([\s\S]*?)<\/Text>/);
    out.push(text ? `# ${text}` : "");
  } else if (plain.includes(name)) out.push(name);
  else if (name === "Set Variable") out.push(`Set Variable [ ${attr(body, /<Name>([^<]*)<\/Name>/)} ; Value: ${c[0]} ]`);
  else if (name === "Set Field By Name") out.push(`Set Field by Name [ ${c[1]} ; ${c[0]} ]`);
  else if (name === "If" || name === "Exit Loop If") out.push(`${name} [ ${c[0]} ]`);
  else if (name === "Set Error Capture" || name === "Allow User Abort") out.push(`${name} [ ${/state="True"/.test(body) ? "On" : "Off"} ]`);
  else if (name === "Go to Layout") out.push(`Go to Layout [ “${attr(body, /<Layout [^>]*name="([^"]*)"/)}” ]`);
  else if (name === "Enter Find Mode") out.push("Enter Find Mode [ Pause: Off ]");
  else if (name === "Perform Find") {
    const stored = /Criteria/.test(body);
    if (stored && !lines) throw new Error("Stored find requests don't go through as text; use enterFindMode");
    out.push(stored ? "Perform Find [ stored ]" : "Perform Find");
  } else if (name === "Commit Records/Requests") out.push("Commit Records/Requests [ With dialog: Off ]");
  else if (name === "Delete Record/Request") out.push("Delete Record/Request [ With dialog: Off ]");
  else if (name === "Revert Transaction") out.push(`Revert Transaction [ Condition: ${c[0]} ; Error Code: ${c[1]} ; Error Message: ${c[2]} ]`);
  else if (name === "New Window")
    out.push(
      `New Window [ window_style: Card ; layout: ${attr(body, /<Layout [^>]*name="([^"]*)"/)} ; layout_destination: SelectedLayout ; height: ${c[0]} ; width: ${c[1]} ; close: No ; minimize: No ; maximize: No ; resize: No ; menu_bar: No ; dim_parent_window: Yes ; toolbars: No ]`
    );
  else if (name === "Close Window") out.push("Close Window [ Current Window ]");
  else if (name === "Perform JavaScript in Web Viewer")
    out.push(`Perform JavaScript in Web Viewer [ object_name: ${c[0]} ; function_name: ${c[1]} ; parameters: ${JSON.stringify(c.slice(2))} ]`);
  else if (name === "Open URL") out.push(`Open URL [ With dialog: Off ; ${c[0]} ]`);
  else if (name === "Exit Script") out.push(`Exit Script [ Text Result: ${c[0]} ]`);
  else if (name === "Insert from URL")
    out.push(`Insert from URL [ Select ; With dialog: Off ; Target: ${attr(body, /<Field>(\$[^<]*)<\/Field>/)} ; ${c.find((x) => x === "$url")} ; cURL options: ${c.find((x) => x === "$curl")} ]`);
  else if (name === "Perform Script") out.push(`Perform Script [ “${attr(body, /<Script [^>]*name="([^"]*)"/)}” ; Parameter: ${c[0] || ""} ]`);
  else if (lines) out.push(`?? ${name}`);
  else throw new Error(`No text form for step "${name}"`);
}
console.log(out.map((l, i) => (lines ? `${i + 1}: ${l}` : l)).join("\n"));
