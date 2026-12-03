import json, sys, urllib.request
GQL = "https://graphql.mainnet.sui.io/graphql"
TABLE = "0x08640c1937afdeb774c004ab0e1d8a8fe1d87fa18cc264964aa7217215232d9d"
FOCUS = "0x961df8c1c8261ac6047f876b650730c713bcc46fe3e2e383aac52e9f4ea519db"
CAP_TYPE = "0x66c91a8560cd64d73d93dd1ec7b61f3f21ad2f66553dd3d7038ca69255479bb7::account::AccountCap"

def q(query):
    req = urllib.request.Request(GQL, json.dumps({"query": query}).encode(), {"content-type": "application/json"})
    out = json.load(urllib.request.urlopen(req, timeout=30))
    if out.get("errors"): raise SystemExit(out["errors"])
    return out["data"]

def norm(a): return "0x" + a[2:].rjust(64, "0")

entries = []
nodes = q('{ address(address:"%s") { dynamicFields(first:50){ nodes { name { json } value { ... on MoveValue { json } } } } } }' % TABLE)["address"]["dynamicFields"]["nodes"]
for n in nodes:
    for c in n["value"]["json"]["contents"]:
        entries.append({"wallet": norm(n["name"]["json"]), "key": c["key"], "cap": norm(c["value"])})

rows, ok = [], True
for e in entries:
    o = q('{ object(address:"%s") { version owner { __typename ... on AddressOwner { address { address } } } asMoveObject { contents { type { repr } json } } } }' % e["cap"])["object"]
    if o is None:
        rows.append({**e, "status": "MISSING"}); ok = False; continue
    c = o["asMoveObject"]["contents"]
    kind = o["owner"]["__typename"]
    holder = norm(o["owner"]["address"]["address"]) if kind == "AddressOwner" else None
    r = {**e, "type": c["type"]["repr"], "field_id": norm(c["json"]["id"]), "field_owner": norm(c["json"]["owner"]), "owner_kind": kind, "holder": holder}
    r["type_ok"] = r["type"] == CAP_TYPE
    r["owner_eq_id"] = r["field_owner"] == r["field_id"] == e["cap"]
    r["held_by_wallet"] = r["holder"] == e["wallet"]
    r["ok"] = r["type_ok"] and r["owner_eq_id"] and r["held_by_wallet"]
    ok &= r["ok"]
    rows.append(r)

for r in rows:
    mark = "FOCUS" if r["wallet"] == FOCUS else "     "
    print(mark, r["key"], r["cap"][:14], "type_ok=%s owner_eq_id=%s held_by_wallet=%s" % (r.get("type_ok"), r.get("owner_eq_id"), r.get("held_by_wallet")))
print("entries:", len(rows), "wallets:", len({r['wallet'] for r in rows}), "ALL type_ok, owner==id and held by wallet:", ok)
for r in rows:
    if not r.get("ok"):
        print("FAIL", r["key"], r["cap"], r.get("status") or "type_ok=%s owner_eq_id=%s held_by_wallet=%s holder=%s" % (r["type_ok"], r["owner_eq_id"], r["held_by_wallet"], r["holder"] or r["owner_kind"]))
json.dump(rows, open(sys.argv[1], "w"), indent=2)
sys.exit(0 if ok else 1)
