#!/usr/bin/env python3
"""Builds authored batches stage1-batch-004..007 (words without images) from audio-only-001..004 word lists.
Categories: categories-v2 (owner decision 17.11.2026). Heuristic + keyword lists; gloss = Ukrainian meaning (to be reviewed).
Run from repo root: python3 scripts/content/build_noimage_batches.py"""
import json, re, unicodedata
S = 'content/enrichment/stage1/'
POS = {'modal auxiliary': 'modal_verb', 'be-verb': 'verb', 'do-verb': 'verb', 'have-verb': 'verb',
       'infinitive-to': 'particle', 'misc': 'adverb'}
W = lambda s: set(s.split())
CAT = {
 'feelings': W('love like hate enjoy fear hope wish worry miss mind prefer care cry laugh smile angry happy sad afraid scared nervous excited bored lonely proud jealous upset surprised pleased glad cheerful crazy embarrassing embarrassed shy worried tired confused disappointed delighted amazed shocked terrified calm relaxed anxious sorry joy happiness envy pity pleasure panic pride feeling mood surprise shock'),
 'body': W('hurt weigh breathe cough sneeze sleep wake wash ill sick healthy sleepless asleep awake dizzy blind deaf pregnant injured fever health heating hip diet medicine drug cold'),
 'food': W('eat drink cook bake taste boil fry pour delicious tasty hungry thirsty sweet sour salty spicy fresh raw ripe beer champagne seafood cigarette snack lunchtime'),
 'language': W('say speak tell talk chat ask answer reply shout whisper call discuss explain mention describe lie translate pronounce spell greet agree argue complain suggest promise offer refuse apologize order mean word sentence letter verb noun adjective grammar pronunciation plural singular punctuation vocabulary paragraph passage comparative superlative capital essay text message email conversation speech dialogue question quiz language'),
 'school': W('learn study teach read write practise practice revise test mark difficult easy exam course textbook semester schoolwork maths science education grade subject homework lesson'),
 'transport': W('drive ride fly travel arrive park cross flight journey tour sightseeing fare'),
 'play': W('play dance sing win lose swim ski skate jump music hobby band club badminton hip-hop pop rap match team champion championship olympics disco drama fun joke leisure entertainment amusement hip'),
 'home': W('clean open close tidy build repair rent washing-up sitting heating'),
 'nature': W('rain snow shine sunny rainy windy cloudy foggy wet warm hot cool earth air east west north south world space ray'),
 'people': W('marry meet invite help friendly kind polite lazy famous rich poor young old married single fat thin tall short popular partner member hero stranger orphan friendship childhood youth generation nationality gender male chairman staff host learner winner beginner fighter killer interviewer psychologist pilgrim spy slave fan ancestor'),
 'time': W('early late daily weekly yearly monthly past future today tomorrow tonight yesterday day week month year minute second hour century midnight noon midday weekday period time moment anniversary'),
}
ORDER = ['time', 'language', 'school', 'feelings', 'body', 'food', 'transport', 'play', 'home', 'nature', 'people']
MONTHS = W('january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday')
def cat_for(en, pos):
    k = en.lower()
    if k in MONTHS: return 'time'
    if pos in ('determiner','pronoun','preposition','conjunction','modal_verb','particle','interjection','adverb') : 
        return 'time' if k in CAT['time'] else 'grammar'
    for c in ORDER:
        if k in CAT[c]: return c
    return {'verb':'actions','adjective':'qualities'}.get(pos,'ideas')
# en_answer_collision (BLOCK): same normalised English answer in one batch — keep one entry (documented in DELTA_content_wordbase)
EXCLUDE = {('mean','adjective'),('may','modal_verb')}
src = [('001','004'),('002','005'),('003','006'),('004','007')]
done = {x['en'] for x in json.load(open(S+'batch-003.authored.json'))['items']}
seen=set(); summary={}
st = json.load(open(S+'uk-stress.json'))
strip = lambda s: unicodedata.normalize('NFC', s.replace('́',''))
for a, b in src:
    items=[]; n=0
    for x in json.load(open(S+f'audio-only-{a}.words.json'))['items']:
        pos = x['pos']
        if a in ('003','004'): pos='noun'
        special = pos in ('be-verb','do-verb','have-verb')
        pos = POS.get(pos,pos)
        if a=='001' and x['en'] in done: continue
        key=(x['en'].lower(),pos)
        if key in seen or key in EXCLUDE: continue
        seen.add(key)
        c = 'grammar' if special else cat_for(x['en'], pos); plain = strip(x['uk'])
        grp = re.sub(r'[^a-z0-9]','',x['en'].lower()[:1]) or 'x'
        it = {"en":x['en'],"pos":pos,"sense":"general","gloss":plain,"uk":plain,"cat":[c],"group":f"{c}-{grp}","img":"none","icons":[],"d":1 if x['cefr']=='A1' else 2}
        if x['us'] and x['en']!='cheque': it['us']=x['us']
        items.append(it); st['words'].setdefault(plain, x['uk'])
        summary.setdefault(b,{}).setdefault(c,0); summary[b][c]+=1
    json.dump({"batch_id":f"stage1-batch-{b}","enrichment_run_id":"agent-2026-11-18-noimage","enrichment_model":"claude-sonnet-5-5","prompt_version":"noimage-v1","taxonomy_version":"categories-v2","stage":1,"note":"Слова без зображення; gloss = переклад (потребує перегляду); теми за ключовими списками, не вручну.","items":items},open(S+f'batch-{b}.authored.json','w'),ensure_ascii=False,indent=2)
json.dump(st,open(S+'uk-stress.json','w'),ensure_ascii=False,indent=2)
print(json.dumps(summary,ensure_ascii=False))
