"""Re-submit independently corrupted live results to the SDK in a disposable peer.
No production handler is called on the fault path. Never print account contents.
"""
from copy import deepcopy
from pathlib import Path
from urllib.request import Request, urlopen
import json
import os

seen = set()


def challenge(who, params, value):
    fixture = Path(os.environ['FAULT_FIXTURE'])
    name = params['name']
    if name in seen:
        return
    variants = {'extra': dict(value, unexpected=True), 'mixed': dict(value, error={'message': 'Denied', 'code': 'X'})}

    def visit(item, path):
        def replace(label, new, remove=False):
            if label in variants or not path:
                return
            updated = deepcopy(value)
            dest = updated
            for key in path[:-1]:
                dest = dest[key]
            if remove:
                del dest[path[-1]]
            else:
                dest[path[-1]] = new
            variants[label] = updated
        if isinstance(item, dict):
            if path:
                replace('nested-extra', dict(item, unexpected=True))
                replace('nested-structure', [])
            for key, child in item.items():
                visit(child, path + [key])
        elif isinstance(item, list):
            replace('array', {'length': len(item)})
            if item:
                visit(item[0], path + [0])
        elif isinstance(item, bool):
            replace('type', 'false')
        elif isinstance(item, (float, int)):
            replace('type', str(item))
            if path[-1] in ('price', 'total', 'quantity', 'budget', 'minutes', 'count', 'id', 'rating', 'eta', 'version', 'earliest'):
                replace('range', -1)
            if path[-1] == 'total':
                replace('totals', item+1)
        elif isinstance(item, str):
            replace('oversize', 'X' * 4097)
            if path[-1] in ('city', 'diet', 'state', 'status', 'meal', 'veg_type', 'status_basis', 'destinationBasis'):
                replace('enum', 'not_an_enum')
            if path[-1] in ('id', 'dish_id', 'order_id', 'status_basis', 'city', 'code', 'name', 'date'):
                replace('missing', None, True)
    visit(value, [])
    payload = json.dumps({'jsonrpc':'2.0','id':3,'method':'tools/call','params':params}).encode()
    try:
        for label, sample in variants.items():
            fixture.write_text(json.dumps(sample))
            req = Request('http://127.0.0.1:3989/mcp?extensions=all', payload,
                          {'Authorization':'Bearer '+who,'Content-Type':'application/json','Accept':'application/json, text/event-stream'})
            with urlopen(req, timeout=15) as response:
                fault = json.load(response)['result']
            assert fault.get('isError') and 'structuredContent' not in fault, (name, label)
            assert 'Output validation error' in fault['content'][0]['text'], (name, label)
    finally:
        fixture.unlink(missing_ok=True)
    seen.add(name)
    print('SDK_MUTATIONS', name, len(variants), *sorted(variants), flush=True)
