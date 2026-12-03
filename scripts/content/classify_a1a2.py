#!/usr/bin/env python3
"""Розподіл слів CEFR-J A1/A2 на «можна зобразити» і «без зображення» (власник 17.11, чат контенту).
Евристика + ручні списки; не нормативна: остаточне рішення за власником. Вихід: JSON і CSV поруч із пакетами Stage 1.
Запуск: python3 scripts/content/classify_a1a2.py"""
import csv, json, collections, pathlib
root = pathlib.Path(__file__).resolve().parents[2]
rows = list(csv.DictReader(open(root / 'content/sources/cefrj-1.5/cefrj-vocabulary-profile-1.5.csv')))
done = {}
for b in ('001', '002'):
    for i in json.load(open(root / f'content/enrichment/stage1/batch-{b}.authored.json'))['items']:
        done[i['en'].lower()] = f'batch-{b}'
W = lambda s: set(x.strip() for x in s.replace('\n', ' ').split(',') if x.strip())

NOUN_DIRECT = W('''airplane/aeroplane, album, apron, bank, bar, baseball, bat, bathroom, bean, bell, bicycle, block, bone, bookstore, box, brain, bridge, brush, bucket, building, butter, cafe/café, candy, CD, CD player, church, cinema, circle, city, classroom, cloth, clothes, coke, college, cookie, cop, corn, couch, cream, credit card, dining room, dish, dollar, DVD, factory, fairy, farm, farmer, field, flag, flat, floor, food, fruit, garden, ghost, glasses, grandma, grandpa, hall, hamburger, heart, hill, hole, hospital, hotel, ice, island, jet, jewelry/jewellery, king, lady, library, light, lily, living room, magazine, mail, mobile phone, newspaper, nurse, office, opera, painting, pants, park, pet, phone, photo, picture, pocket, pool, poster, prince, princess, radio, rat, ribbon, rose, sailor, scientist, seat, shelf, shop, shoulder, sign, singer, sky, soccer, stage, stone, store, street, subway, sugar, supermarket, swimming pool, telephone, television, temple, theater/theatre, ticket, tower, town, trousers, T-shirt/tee-shirt, tube, turkey, umbrella, uncle, aunt, son, daughter, husband, wife, vase, vegetable, video, volleyball, waiter, waitress, wall, watch, wheel, yard, yogurt/yoghurt, zoo, bell, bookstore, bucket, button, CD, mobile, mobile phone, owner, rat, singer, smith, tube, dad, daddy, mom, mum, mommy/mommie, grandparent, boyfriend, girlfriend, kid, guy, bag, cartoon, camp, guest, musician, reporter, engineer, driver, worker, writer, player, actor, officer, cop, coach, leader, reader, neighbor/neighbour, foreigner, farmer, doctor/Dr./Dr, pilot, ring''')
NOUN_SCENE = W('''afternoon, art, band, birth, birthday, breakfast, celebration, classmate, class, collection, concert, contest, conversation, dance, dancing, dinner, drama, evening, event, festival, fight, fishing, game, goal, group, haircut, holiday, home, hometown, homework, hour, interview, kick, kiss, lesson, lunch, meal, meeting, morning, night, noise, party, picnic, play, pleasure, pollution, practice, present, ride, run, shopping, smile, smoke, smoking, spring, summer, autumn, winter, sunshine, surf, swim, swimming, trip, vacation, visit, walk, wash, weather, weekend, wedding, week, work, drink, dream, cry, call, climb, cook, catch, drive, date, march, match, paint, shake, turn, test, speech, story, subject, sport, team, rule, plan, page, line, list, word, question, answer, letter, message, note, number, sign, address, age, change, hobby, job, language, news, history, science, math/maths, music, culture, technology, art, health, love, life, peace, war, time, day, week, month, year, today, tomorrow, minute, moment''')
# Сюди потрапляють лише справжні «сцени»; усе з NOUN_SCENE, що не показується однією сценою, фільтрується нижче
SCENE_OK = W('''birthday, breakfast, concert, dinner, evening, festival, fishing, game, haircut, holiday, homework, lesson, lunch, meal, meeting, morning, night, party, picnic, shopping, summer, autumn, winter, spring, swimming, trip, vacation, wedding, weather, weekend, dancing, class, classmate, camp, sunshine, smile, kiss, fight, interview, contest, team, sport, kick, ride, surf, swim, walk, climb, cry, wash, catch, cook, drive, dream, play, run, practice, noise, smoke, smoking, dance, shake, test, hour, afternoon''')
NOUN_DIRECT_A2 = W('''alarm clock, angel, ankle, apartment, armchair, astronaut, athlete, balcony, barbecue, barber, basket, battery, bay, bench, belt, blackboard, blanket, blood, bookcase, bookshelf, bookshop, bra, brake, branch, bride, bulb, bus station, bus stop, bush, cab, cafeteria, calendar, camping, can, captain, car park, cash, cassette, castle, cereal, chain, chef, cheek, chess, chest, chili/chilli, chimpanzee, chin, clown, coast, coin, cola, comb, comic, container, cooker, cooler, countryside, court, cricket, crown, cruise, cupboard, curry, dam, dancer, dentist, department store, desert, dessert, diamond, diary, digital camera, dinosaur, drawer, drill, earring, elevator, envelope, escalator, euro, fence, feather, film, fisherman, flood, flour, fog, folder, footballer, forest, frame, furniture, garage, garlic, gate, globe, gold, golf, guard, ham, handbag, handle, headphone, hockey, honey, hunter, insect, jam, jelly, kit, lake, lawyer, lemonade, lip, lock, mall, market, medal, melon, menu, metal, mirror, mosque, motorway, MP3 player, mug, museum, mushroom, napkin, novel, oak, oil, olive oil, omelet/omelette, onion, oven, pan, pasta, pea, pear, pepper, perfume, petrol, petrol station, photograph, photographer, pill, pilot, planet, plant, playground, police officer, police station, policeman, policewoman, portrait, post office, printer, queen, racket, raincoat, receipt, refrigerator, ring, road, robin, rock, roof, root, rope, roundabout, rugby, runner, salt, sauce, scale, screen, screw, seaside, seed, shampoo, shell, shop assistant, shore, short/shorts, sink, ski, skiing, skate, skateboarding, slice, snack, soap, soldier, spaceship, spaghetti, speaker, sports center/sports centre, square, stadium, stair, stamp, statue, steak, stomach, storm, stove, string, suit, suitcase, sunflower, sunglasses, supper, swimsuit, tablespoon, tap, tape, tear, thief, thunderstorm, tie, tights, toast, toe, toothbrush, tour guide, tourist, traffic light, tram, traveler/traveller, treasure, uniform, university, valley, village, violin, wallet, washing machine, wave, website, web page, wedding, wheelchair, wine, wood, wool, adult, baby, bug, flea, bite, burn, drop, gram/gramme, kilo, kilogram/kilogramme, kilometer/kilometre, meter/metre, centimeter/centimetre, liter/litre, cent, pence, inch, clerk, secretary, receptionist, customer, passenger, visitor, patient, teenager, schoolchild, grandchild, granddad, granddaughter, grandson, granny, pal, penfriend/pen friend, bride, sweetheart, lover, farmer, student, headteacher, boss, manager, director, editor, author, painter, composer, citizen, driver, cleaner, businessman, businesswoman, artist''')
NOUN_DIRECT_A2 |= W('''beef, belly, body, climbing, drawing, earthquake, headache, machine, mineral water, palace, parent, restaurant, drugstore, grocery store, garbage, fast food, board game, video game, swimming costume, table tennis, skating, snowboarding, sailing, surfing, cycling, hiking, hike, movie, song, instrument, soda, soft drink, animal, toothache, stomachache, cooking, kingdom, pair, couple, crowd, cousin, volcano, sunlight, daylight, breeze, dust, ground, heat, traffic, landscape, scenery, crime, robbery, wake, vote, painting, display, sign, trap, track, path, lane, highway, motorway, exercise, show, circus''')
NOUN_DIRECT |= NOUN_DIRECT_A2
VERB_DIRECT = W('''blow, brush, carry, catch, clean, close, cook, cut, dance, draw, drink, drop, eat, fly, hide, jump, kick, laugh, listen, open, paint, pick, play, push, rain, read, ride, run, sing, sit, sleep, swim, walk, wash, watch, wear, write, look, see, climb, cry, dry, fall, hug, pour, pull, snow, stand, throw, bake, boil, drive, sew, hit, hold, kiss, point, shine, smoke, spill, splash, surf, swallow, sweat, tidy, bend, bury, cross, pack, park, repair, roast, shoot, steal, wander, cheer, click, freeze, hand, land, pass, print, raise, reach, rob, shut, text, bank, camp, copy, cover, count, dress, email, face, fill, follow, gather, hurry, mix, move, order, phone, ring, shout, sound, wait, wake''')
VERB_SCENE = W('''add, arrive, ask, borrow, break, bring, build, buy, celebrate, change, collect, come, discuss, enjoy, exercise, find, give, go, greet, grow, help, introduce, invite, join, leave, learn, meet, pay, practice/practise, put, repeat, sell, share, show, speak, spend, start, stay, step, stop, study, take, talk, teach, thank, travel, turn, use, visit, welcome, win, work, communicate, chat, argue, apologize/apologise, attack, call, check, compare, complain, create, decide, develop, earn, explore, hold, invade, invent, lend, lie, lose, marry, offer, perform, prepare, print, produce, record, relax, rent, return, send, serve, suggest, train, understand, worry, wonder, discover, destroy, die, cause, confuse''')
VERB_SCENE -= VERB_DIRECT
ADJ_DIRECT = W('''afraid, angry, awake, beautiful, big, bright, broken, busy, cloudy, cold, cool, cute, dark, delicious, dirty, dry, empty, fat, foggy, full, funny, glad, handsome, happy, heavy, high, hot, hungry, large, lazy, little, long, lonely, lovely, noisy, old, open, closed, pretty, quiet, rainy, rich, sad, short, shy, sick, slow, small, snowy, strong, sunny, sweet, tall, thick, thin, tight, tired, ugly, warm, wet, windy, young, excited, surprised, worried, bored, brave, dizzy, asleep, alive, dead, crowded, wild, wooden, plastic, golden, silver, gold, sandy, electric, magic, royal, fresh, raw, fried, boiled, grilled, ill, thirsty, sleepy, slim, soft, wide, straight, square, broken, comfortable, clean, fast, low, weak, angry, nervous, frightened, confused, upset, married, naked, loose, smooth, lost, missing, peaceful, relaxed, mad, silly, playful, gentle, tidy, frightening, exciting, interesting, boring''')
COLORS = W('''black, blue, brown, gray/grey, green, orange, pink, red, white, yellow, purple, cream, blonde, colorful/colourful, orange''')
NUMBERS_NOTE = 'число: цифра / кількість предметів (рішення про показ — окремо)'
SERVICE = {'determiner', 'pronoun', 'preposition', 'conjunction', 'modal auxiliary', 'be-verb', 'do-verb', 'have-verb', 'infinitive-to', 'interjection'}
SPATIAL = W('''in, on, under, behind, between, near, next to, in front of, over, above, below, inside, outside, up, down, here, there, around, across, along, through, into, onto, out of, off, back, away''')
MONTHS_DAYS = W('''January, February, March, April, May, June, July, August, September, October, November, December, Monday, Tuesday, Wednesday, Thursday, Friday, Saturday, Sunday''')

out = []
for r in rows:
    if r['CEFR'] not in ('A1', 'A2'): continue
    h, pos, lvl = r['headword'], r['pos'], r['CEFR']
    key = h.split('/')[0].lower()
    cls, kind, why = 'no_image', '', ''
    if pos == 'noun':
        if h in MONTHS_DAYS: why = 'календарна назва: без власної картинки'
        elif h in COLORS: cls, kind = 'image_color', 'кольорова пляма (питання COLORS чекає власника)'
        elif h in NOUN_DIRECT: cls, kind = 'image', 'пряме зображення'
        elif h in SCENE_OK: cls, kind = 'image', 'сцена (складніше, лише з однією зрозумілою сценою)'
        else: why = 'абстрактний або узагальнений іменник'
    elif pos == 'verb':
        if h in VERB_DIRECT: cls, kind = 'image', 'пряме зображення дії'
        elif h in VERB_SCENE: why = 'складна дія: потрібна сцена з кількома учасниками чи предметами'
        else: why = 'абстрактна або ментальна дія'
    elif pos == 'adjective':
        if h in COLORS: cls, kind = 'image_color', 'кольорова пляма (питання COLORS чекає власника)'
        elif h in ADJ_DIRECT: cls, kind = 'image', 'пряме зображення ознаки'
        else: why = 'оцінка, абстрактна ознака або відношення'
    elif pos == 'number': cls, kind = 'image_number', NUMBERS_NOTE
    elif pos in SERVICE: why = 'службове слово (граматична функція)'
    elif pos == 'adverb':
        if h in SPATIAL: cls, kind = 'image', 'сцена: просторове положення'
        else: why = 'прислівник (спосіб, час, ступінь)'
    else: why = 'службове слово'
    if pos in ('preposition',) and h in SPATIAL: cls, kind, why = 'image', 'сцена: просторове положення', ''
    dn = done.get(key, done.get(h.lower(), ''))
    if dn and cls == 'no_image': cls, kind, why = 'image', f'є піктограма ({dn})', ''
    out.append({'headword': h, 'pos': pos, 'cefr': lvl, 'class': cls, 'kind': kind, 'reason': why, 'done': done.get(key, done.get(h.lower(), ''))})
json.dump(out, open(root / 'content/enrichment/stage1/a1a2-split.json', 'w'), ensure_ascii=False, indent=1)
c = collections.Counter((x['class'], x['pos']) for x in out)
print(len(out)); 
for k, v in sorted(c.items()): print(k, v)
