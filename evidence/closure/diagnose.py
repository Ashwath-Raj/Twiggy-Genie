"""Independent read of official menu availability and constraints, without model calls."""
from pathlib import Path
import json
base = Path('data/twiggy_genie_v1')
read = lambda name: json.loads((base / (name+'.json')).read_text())
shops = {r['id']:r for r in read('restaurants')}
for case in read('intents'):
    i = case['id']
    if i not in (5,6,15,20,29,34):
        continue
    p = case['profile']
    local = [s for s in shops.values() if s['city'] == p['city']]
    if i == 6:
        print(i, len(local),'local restaurants, exact name matches',sum(s['name'].casefold()=='spice house 7' for s in local),'R007 is',shops['R007']['name'])
        continue
    dessert = i in (20,34)
    term = 'Paneer Biryani' if i == 5 else 'Chicken Biryani'
    items = [d for d in read('dishes') if shops[d['restaurant_id']] in local and
             (shops[d['restaurant_id']]['cuisine']=='Desserts' if dessert else term.casefold() in d['name'].casefold())]
    opened = [d for d in items if shops[d['restaurant_id']]['is_open']]
    safe = [d for d in opened if not set(p['allergens']).intersection(d['allergens']) and
            (p['diet']=='nonveg' or d['veg_type']=='veg')]
    n = 10 if i==5 else 1 if dessert else 2
    cap = 150 if dessert else p.get('budget')
    print(i,p['city'],'matched/open/profile',len(items),len(opened),len(safe),
          'min subtotal',min((n*d['price'] for d in safe),default=None),'cap',cap,
          'within cap',sum(not cap or n*d['price']<=cap for d in safe))
