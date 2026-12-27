"""Read domain effects independently from the request, initial snapshot and recovered SQLite store."""
import hashlib,json,sqlite3

def verify(source,file,i,tables):
    request=json.loads(source.with_suffix('.json').read_text())
    try:
        body=json.loads(request.get('body','{}'))
        if i>=57:body=body['params']['arguments']
    except (ValueError,TypeError):body={}
    db=sqlite3.connect(file.resolve().as_uri()+'?mode=ro',uri=True)
    db.execute('ATTACH DATABASE ? AS prior',(source.resolve().as_uri()+'?mode=ro',))
    def sql(s,*args):return db.execute(s,args).fetchall()
    def single(s,*args):
        rows=sql(s,*args)
        assert len(rows)==1,'single'
        return rows[0]
    user,=single('SELECT uid FROM prior.sessions WHERE hash=?',hashlib.sha256(request['auth'].split()[-1].encode()).hexdigest())
    def delta(t,cols='*',removed=False):
        a,b=('prior','main') if removed else ('main','prior')
        return sql(f'SELECT {cols} FROM (SELECT * FROM {a}.{t} EXCEPT SELECT * FROM {b}.{t})')
    def one_new(t,cols='*'):
        [v]=delta(t,cols)
        return v
    def own(t):
        assert one_new(t,'uid')==(user,)
    def field(t,col,fields):
        value=json.loads(one_new(t,col)[0])
        for f in fields:assert body[f]==value[f],f

    if i in (4,5):own('menu_drafts')
    if i==6:
        assert delta('proposals','uid',True)==[(user,)]
    if i==7:
        guest,payload=one_new('proposals','guest,body')
        assert guest==user and body['dish_id'] in payload
    if i in (8,12):
        for t in (['dialogue','agent_requests'] if i==8 else ['memory_facts','memory_orders','memory_cutoffs','preference_episodes','recommendation_feedback','recommendation_feedback_history']):
            assert not sql('SELECT 1 FROM '+t+' WHERE uid=?',user)
    if i in (9,13):
        own('memory_facts')
        own('memory_revisions')
        assert json.loads(one_new('memory_facts','body')[0])['value']==body['value']
    if i in (10,11):
        table,col=('memory_facts','key') if i==10 else ('preference_episodes','id')
        assert delta(table,'uid,'+col,True)==[(user,request['path'].split('/')[-1])]
    if i==14:assert one_new('control_versions','reason')==('rollback',)
    if i==15:assert one_new('control_versions','reason,experiment')==('promotion',body['id'])
    if i==19:assert delta('simulation_scenarios','uid',True)==[(user,)]
    if i==20:assert one_new('simulation_scenarios','uid,name')==(user,body['name'])
    if i in (21,22):
        batch,actor,status=one_new('food_import_events','batch,actor,status')
        assert actor==user and single('SELECT status FROM food_imports WHERE id=?',batch)==(status,)
    if i==23:assert not sql('SELECT 1 FROM order_policy WHERE uid=?',user)
    if i==24:
        for t in ['recommendation_feedback','recommendation_feedback_history']:
            assert not sql('SELECT 1 FROM '+t+' WHERE uid=? AND dish_id=?',user,request['path'].split('/')[-1])
    if i==25:
        for t in ['recommendation_feedback','recommendation_feedback_history']:
            assert one_new(t,'uid,dish_id,value')==(user,body['dish_id'],body['value'])
    if i in (26,57,60,61):
        did=body['dish_id']
        qty=lambda schema:single('SELECT COALESCE(SUM(qty),0) FROM '+schema+'.cart WHERE uid=? AND did=?',user,did)[0]
        expected=0 if i==60 else body.get('quantity',1)+(qty('prior') if i!=61 else 0)
        assert qty('main')==expected
    if i in (27,44):
        target=request['path'].split('/')[-2]
        if i==27:
            receipt,=single("SELECT receipt FROM prior.orders WHERE uid=? AND id=?",user,target)
            lines=sorted((item['id'],item['quantity']) for item in json.loads(receipt)['items'])
        else:
            plan,=single("SELECT body FROM prior.meal_plans WHERE uid=? AND id=?",user,target)
            slot=json.loads(plan)['slots'][body['index']]
            lines=[(slot['dish_id'],slot.get('quantity',1))]
            assert single("SELECT plan_id,slot,did,quantity FROM planned_cart_origins WHERE uid=?",user)==(target,body['index'],*lines[0])
        assert lines and sql("SELECT did,qty FROM cart WHERE uid=? ORDER BY did",user)==lines
        assert not sql("SELECT 1 FROM confirmations WHERE uid=?",user)
    if i in (30,64):
        profile=json.loads(single('SELECT profile FROM users WHERE id=?',user)[0])
        for key in ['diet','budget','city','memory']:
            if key in body:assert profile[key]==body[key]
    if i in (31,32):
        assert one_new('catalogue_version_audit','actor')==(user,)
    if 33<=i<=39:
        rid=request['path'].split('/')[3]
        assert one_new('ops_events','rid,uid')==(rid,user)
        if i==33:field('restaurant_overrides','body',['open_hours'])
        if i==34:assert json.loads(one_new('restaurant_weekly_hours','body')[0])==body['schedule']
        if i in (35,36):field('dishes','body',['name','price'] if i==35 else ['price'])
        if i==37:assert one_new('inventory','enabled,units')==(body['enabled'],body['units'])
        if i==38:assert one_new('order_simulation','preparation,delivery')==(body['preparation'],body['delivery'])
    if i in (40,42,43,65):
        own('meal_plans')
        if i in (40,65):field('meal_plans','body',['name'])
        if i==43:assert body['dish_id'] in one_new('meal_plans','body')[0]
    if i in (41,54):
        assert delta(tables[i],'uid',True)==[(user,)]
    if i==46:
        own('reminder_settings')
        field('reminder_settings','body',['enabled','quietStart','quietEnd'])
    if i==47:assert one_new('draft_reminders','uid,did,label,repeat')==(user,body['dish_id'],body['label'],body['repeat'])
    if i==48:
        target=request['path'].split('/')[-1]
        assert body['action']=='skip'
        old,repeat=single("SELECT cadence,repeat FROM prior.reminder_baskets JOIN prior.draft_reminders USING(id) WHERE uid=? AND id=?",user,target)
        due,status=single("SELECT due,status FROM draft_reminders WHERE uid=? AND id=?",user,target)
        assert repeat in ('daily','weekly') and status=='active'
        assert due>old and (due-old)%((1 if repeat=='daily' else 7)*86400000)==0
        assert single("SELECT cadence FROM reminder_baskets WHERE id=?",target)==(due,)
        own('draft_reminders')
    if i==49:assert one_new('spending_targets','uid,period,amount')==(user,body['period'],body['target'])
    if i in (50,51,62,63):
        gid,member,limit=one_new('group_members','gid,uid,budget')
        assert (member,limit)==(user,body['budget'])
        if i in (50,62):assert one_new('shared_groups','id,host,rid,state')==(gid,user,body['restaurant_id'],'open')
    if i==52:assert one_new('group_lines','uid,did,qty')==(user,body['dish_id'],body['quantity'])
    if i==53:
        target=request['path'].split('/')[-2]
        assert single("SELECT state FROM prior.shared_groups WHERE id=? AND host=?",target,user)==('staged',)
        assert one_new('shared_groups','id,host,state')==(target,user,'open')
        assert not sql("SELECT 1 FROM cart WHERE uid=?",user)
        assert not sql("SELECT 1 FROM confirmations WHERE uid=?",user)
    if i==55:
        draft,revision=one_new('menu_review_publications')
        assert revision==body['revision']
        assert single('SELECT uid FROM prior.menu_drafts WHERE id=?',draft)==(user,)
    if i==56:assert one_new('menu_drafts','uid,revision')==(user,body['revision']+1)
    db.close()
