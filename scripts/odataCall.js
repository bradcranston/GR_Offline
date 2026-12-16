// One OData request as script steps. Leaves the reply in $response and any problem, in
// words, in $err. Shared by UploadChanges and UploadContacts.
const S = require("./fmSteps");

const AUTH_FN = "_ODataAuth ( )";

function curlFor(method, withBody) {
  const parts = [
    `"--X ${method}`,
    '--H \\"Accept: application/json\\"',
    '--H \\"OData-Version: 4.0\\"',
  ];
  if (withBody) parts.push('--H \\"Content-Type: application/json\\"');
  parts.push(`--H \\"Authorization: Basic " & ${AUTH_FN} & "\\"`);
  if (withBody) parts.push("--data @$body");
  parts.push("--location");
  parts.push("--dump-header $headerResponse");
  parts.push('"');
  return parts.join("\n");
}

// HTTP status of the final response. --location can produce several header
// blocks, so take the last "HTTP/" line. A status check catches 401/403/404
// with non-JSON bodies that an error.message check alone would miss.
const STATUS_CALC = `Let ( p = Position ( $headerResponse ; "HTTP/" ; Length ( $headerResponse ) ; -1 ) ; GetAsNumber ( Middle ( $headerResponse ; Position ( $headerResponse ; " " ; p ; 1 ) + 1 ; 3 ) ) )`;

function httpCall(method, withBody, urlCalc, failPrefix) {
  return [
    S.setVar("$url", urlCalc),
    S.setVar("$curl", curlFor(method, withBody)),
    S.setVar("$headerResponse", `""`),
    S.insertFromURL("$url", "$curl", "$response"),
    S.setVar("$netError", "Get ( LastError )"),
    S.setVar("$status", STATUS_CALC),
    // A successful DELETE answers 204 with no body, which Insert from URL reports as
    // error 10. Read as a network failure, every delete looked like it hadn't gone
    // (sandbox, 2026-12-16). Trust the status instead.
    S.ifStep(
      method === "DELETE"
        ? `$netError ≠ 0 and not ( $netError = 10 and $status ≥ 200 and $status ≤ 299 )`
        : `$netError ≠ 0`
    ),
    S.setVar("$err", `"${failPrefix}: could not reach the server (error " & $netError & ")."`),
    S.elseStep(),
    S.ifStep(`$status < 200 or $status > 299`),
    S.setVar(
      "$err",
      `"${failPrefix}: server said " & $status & Case ( not IsEmpty ( JSONGetElement ( $response ; "error.message" ) ) and JSONGetElement ( $response ; "error.message" ) ≠ "?" ; " -- " & JSONGetElement ( $response ; "error.message" ) ; "" ) & "."${withBody ? ` & If ( $status = 400 ; " Sent: " & Left ( $body ; 800 ) ; "" )` : ""}`
    ),
    S.endIf(),
    S.endIf(),
  ];
}

module.exports = { httpCall };
