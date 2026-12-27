"""Replay exactly the existing ranking questions, checking the score decomposition in the HTTP results."""
import ast,json,os,math
from pathlib import Path
from urllib.request import Request,urlopen
inputs=ast.literal_eval(Path("tests/product-ranking.mjs").read_text().split("const queries = ")[1].split("const recommendations")[0].strip())
def post(path,body,token=""):
    return json.load(urlopen(Request(os.environ["BASE_URL"]+"/api/"+path,json.dumps(body).encode(),
                            {"Content-Type":"application/json","Authorization":"Bearer "+token}),timeout=60))
totals=dict(lexical=0,semantic=0,phonetic=0,changed=0,hits=0)
for i,(locale,query,expected,*exclude) in enumerate(inputs,1):
    token=post("eval/token",dict(city="Bengaluru",diet="nonveg",budget=1000,allergens=exclude[0] if exclude else []))["token"]
    result=post("discovery/search",dict(query=query,limit=5),token)
    hits=[h for h in result['hits'] if not h.get("evidence")]
    assert all(x["score"]>=y["score"] for x,y in zip(hits,hits[1:]))
    for hit in hits:
        s=hit["signals"]
        fusion=sum(1/(60+r) for r in (s["lexicalRank"],s["semanticRank"]) if r)
        assert math.isclose(s["fusion"],fusion)
        totals["lexical"]+=int(bool(s["lexicalRank"]))
        totals["semantic"]+=int(bool(s["semanticRank"]))
        totals["phonetic"]+=int(s["phonetic"]>.45)
        totals["hits"]+=1
    changed=any(a["signals"]["fusion"]<b["signals"]["fusion"] for a,b in zip(hits,hits[1:]))
    totals["changed"]+=int(changed)
    print(i,locale,result["backend"],len(hits),"hits","inversion" if changed else "no inversion","label matches",sum(h['family'] in expected for h in hits))
assert all(totals.values())
print("PASS 7-349 verified reciprocal ranks, final score ordering and reranking relative to fusion",totals)
