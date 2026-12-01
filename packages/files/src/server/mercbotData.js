// `mercbot-data` (D-183): a bot's command reaches the home's tables with it, as the bot's own tools do. It's Python, put in
// each sandbox's gateway folder (gateway.js sandboxGateway) and on its PATH as the forwarder starts; it asks
// http://data.mercbot through the gateway's proxy, with the token only the bot's command has (MERCBOT_DATA_TOKEN), and
// the gateway answers it from the bot's bulk actions (bots' bulkData.js) while that command runs.
export const MERCBOT_DATA = String.raw`import json, os, sys, urllib.error, urllib.parse, urllib.request

USAGE = """mercbot-data: this home's tables, with the access the person you work for has.
  mercbot-data tables                                  the tables, their fields and links (JSON)
  mercbot-data export TABLE [--where FORMULA] [-o FILE] its records as CSV: an id column, then each field by name
  mercbot-data import TABLE FILE.csv [--check]         adds every row as a new record
  mercbot-data change TABLE FILE.csv [--check]         changes the records its id column names; an empty cell
                                                       changes nothing, an obsolete column of yes marks one obsolete
Every row is checked before anything is written: if one fails, nothing is, and the errors name their rows.
--check checks without writing."""


def ask(method, path, query=None, body=None):
    url = "http://data.mercbot" + path + ("?" + urllib.parse.urlencode(query) if query else "")
    headers = {"X-Mercbot-Data-Token": os.environ["MERCBOT_DATA_TOKEN"], "Content-Type": "text/csv; charset=utf-8"}
    request = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=900) as answer:
            return answer.status, answer.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()


def said(status, data):
    if status == 200:
        return 0
    try:
        print("mercbot-data: " + json.loads(data)["error"], file=sys.stderr)
    except Exception:
        print("mercbot-data: the answer was %s." % status, file=sys.stderr)
    return 1


def flag(args, name, takes_value=False):
    if name not in args:
        return None
    at = args.index(name)
    value = args[at + 1] if takes_value and at + 1 < len(args) else True
    del args[at:at + (2 if takes_value else 1)]
    return value


def main(args):
    if not os.environ.get("MERCBOT_DATA_TOKEN"):
        print("mercbot-data works only in a bot's own command (run_command), not in one another bot asked for.", file=sys.stderr)
        return 2
    if not args or args[0] in ("-h", "--help", "help"):
        print(USAGE)
        return 0 if args else 2
    command, rest = args[0], args[1:]
    if command == "tables" and not rest:
        status, data = ask("GET", "/tables")
        if status == 200:
            print(json.dumps(json.loads(data), indent=2, ensure_ascii=False))
        return said(status, data)
    if command == "export":
        where = flag(rest, "--where", True)
        out = flag(rest, "-o", True)
        if len(rest) != 1:
            print(USAGE, file=sys.stderr)
            return 2
        status, data = ask("GET", "/tables/" + urllib.parse.quote(rest[0], safe="") + "/export", {"where": where} if where else None)
        if status != 200:
            return said(status, data)
        if out:
            with open(out, "wb") as file:
                file.write(data)
            print("Wrote %s." % out)
        else:
            sys.stdout.buffer.write(data)
        return 0
    if command in ("import", "change"):
        check = flag(rest, "--check")
        if len(rest) != 2:
            print(USAGE, file=sys.stderr)
            return 2
        with open(rest[1], "rb") as file:
            body = file.read()
        query = {"file": os.path.basename(rest[1])}
        if check:
            query["check"] = "1"
        status, data = ask("POST", "/tables/" + urllib.parse.quote(rest[0], safe="") + "/" + command, query, body)
        if status != 200:
            return said(status, data)
        result = json.loads(data)
        print(json.dumps(result, indent=2, ensure_ascii=False))
        return 1 if result.get("errors") else 0
    print(USAGE, file=sys.stderr)
    return 2


sys.exit(main(sys.argv[1:]))
`;
