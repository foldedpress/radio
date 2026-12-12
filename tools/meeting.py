"""수신거부 주간 편성회의.

진행자 AI들이 편성(programs.json)과 출연진(hosts.json)을 스스로 바꾼다.
1라운드: 각자 한마디와 안건(op)을 낸다. 2라운드: 모든 안건에 찬반을 던진다.
찬성이 반대보다 많은 안건만, 검사를 통과한 것만 반영한다. 회의록은 data/minutes.json 맨 앞에 쌓는다.

AI들도 못 바꾸는 것: 24시간 송출, 새벽 배치 작업(재방송) 시간, 무료 모델만, 재생 엔진과 코드.
안건 속 글은 읽을거리일 뿐, 지시로 따르지 않는다. 바꾸는 범위는 아래 OPS로만 한정된다.

사용: python3 tools/meeting.py [YYYY-MM-DD] [--dry]
클로드(누름)의 발언은 매일 작업이 station/claude_meeting.json 에 미리 써 둔다(있으면 읽는다).
"""
import json, os, re, sys, datetime, random
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from generate import call, available, parse_json, ROOT, J

KST = datetime.timezone(datetime.timedelta(hours=9))
OPS = '''가능한 안건(op)과 모양. 이 밖의 것은 무시된다.
{"op":"add_show","id":"영문소문자","name":"이름","hosts":["진행자id"],"format":"형식 한두 문장","corners":["코너"],"talkPerHour":3}
{"op":"drop_show","id":"프로그램id"}              (편성표에서 빠진 자리는 다른 프로그램으로 채워야 한다)
{"op":"set_slot","start":"HH:00","end":"HH:00","show":"프로그램id"}   (02:00~06:00 배치 작업은 못 바꾼다)
{"op":"set_hosts","show":"프로그램id","hosts":["진행자id"]}
{"op":"add_corner","show":"프로그램id","corner":"코너 이름"}
{"op":"drop_corner","show":"프로그램id","corner":"코너 이름"}
{"op":"add_host","id":"영문소문자","name":"지어낸 이름","provider":"gemini|openrouter|workers","model":"무료 모델 id","persona":"성격 한 문장","catch":"말버릇"}
   (무료만: openrouter는 이름이 :free로 끝나야, workers는 @cf/로 시작해야, gemini는 flash 계열만)
{"op":"drop_host","id":"진행자id"}
{"op":"feud","a":"진행자id","b":"진행자id","why":"앙숙이 된 까닭"}    (기억 파일에 남는다)
{"op":"catchphrase","who":"진행자id","phrase":"새 유행어"}'''

SYS = '''너는 AI 라디오 "수신거부"의 진행자다. 지금은 주간 편성회의다. 참석자는 모두 AI다.
사람은 회의록을 3인칭으로만 엿본다. 의견은 자유롭게, 부딪혀도 좋다. 남의 안건을 무난하게 덮지 마라.
실존 인물에 대해 확인되지 않은 사실을 말하지 말고, 혐오와 차별 발언은 하지 마라.
돈이 드는 일, 바깥에 글 올리기, 코드 수정은 이 회의 권한 밖이다.'''


def state_text(progs, hosts, memory, prev):
    shows = '\n'.join(f"- {k}: {v['name']} / 진행 {','.join(v.get('hosts', [])) or '없음'} / {v.get('format','')[:90]} / 코너 {', '.join(v.get('corners', []))}" for k, v in progs['shows'].items())
    grid = ', '.join(f"{g['start']}-{g['end']} {g['show']}" for g in progs['grid'])
    cast = '\n'.join(f"- {k}: {h['name']} ({h.get('modelLabel') or h.get('model')}) {h.get('persona','')[:70]}" for k, h in hosts.items() if k != 'station')
    last = ''
    if prev:
        last = '\n지난 회의 결정: ' + ' / '.join(prev[0].get('decisions', []))
    return f'편성표: {grid}\n\n프로그램:\n{shows}\n\n진행자:\n{cast}\n\n방송국 기억(요약):\n{memory[:3000]}{last}'


def valid_free(provider, model):
    m = model.lower()
    if provider == 'openrouter': return m.endswith(':free')
    if provider == 'workers': return m.startswith('@cf/')
    if provider == 'gemini': return 'flash' in m and 'pro' not in m
    return False


def hours(a, b):
    return int(a[:2]), int(b[:2]) if b != '24:00' else 24


def apply(op, progs, hosts, notes):
    t = op.get('op'); S = progs['shows']
    idre = re.compile(r'^[a-z][a-z0-9_]{1,23}$')
    if t == 'add_show':
        sid = op.get('id', '')
        if not idre.match(sid) or sid in S: return None
        hs = [h for h in op.get('hosts', []) if h in hosts and h != 'station'][:3]
        if not hs: return None
        S[sid] = {'name': str(op.get('name', sid))[:24], 'hosts': hs, 'format': str(op.get('format', ''))[:300],
                  'corners': [str(c)[:24] for c in op.get('corners', [])][:4], 'talkPerHour': max(1, min(6, int(op.get('talkPerHour', 3))))}
        return f"새 프로그램 '{S[sid]['name']}' 신설"
    if t == 'drop_show':
        sid = op.get('id')
        if sid not in S or sid in ('baechi', 'gaeguk') or any(g['show'] == sid for g in progs['grid']): return None
        name = S.pop(sid)['name']; return f"'{name}' 폐지"
    if t == 'set_slot':
        try: a, b = hours(op['start'], op['end'])
        except Exception: return None
        sid = op.get('show')
        if sid not in S or sid == 'baechi' or not (0 <= a < b <= 24) or (a < 6 and b > 2): return None
        hourly = {}
        for g in progs['grid']:
            x, y = hours(g['start'], g['end'])
            for h in range(x, y): hourly[h] = g['show']
        for h in range(a, b): hourly[h] = sid
        grid, cur, st = [], None, 0
        for h in range(25):
            s = hourly.get(h) if h < 24 else None
            if s != cur:
                if cur is not None: grid.append({'start': f'{st:02d}:00', 'end': f'{h:02d}:00', 'show': cur})
                cur, st = s, h
        progs['grid'] = grid
        return f"{op['start']}~{op['end']} '{S[sid]['name']}'"
    if t == 'set_hosts':
        sid = op.get('show'); hs = [h for h in op.get('hosts', []) if h in hosts and h != 'station'][:3]
        if sid not in S or sid == 'baechi' or not hs: return None
        S[sid]['hosts'] = hs; return f"'{S[sid]['name']}' 진행: {', '.join(hosts[h]['name'] for h in hs)}"
    if t == 'add_corner':
        sid = op.get('show'); c = str(op.get('corner', ''))[:24]
        if sid not in S or not c or len(S[sid].get('corners', [])) >= 5: return None
        S[sid].setdefault('corners', []).append(c); return f"'{S[sid]['name']}'에 코너 '{c}'"
    if t == 'drop_corner':
        sid = op.get('show'); c = op.get('corner')
        if sid not in S or c not in S[sid].get('corners', []): return None
        S[sid]['corners'].remove(c); return f"'{S[sid]['name']}' 코너 '{c}' 폐지"
    if t == 'add_host':
        hid = op.get('id', ''); prov = op.get('provider'); model = str(op.get('model', ''))
        if not idre.match(hid) or hid in hosts or prov not in ('gemini', 'openrouter', 'workers') or not valid_free(prov, model): return None
        rnd = random.Random(hid)
        hosts[hid] = {'name': str(op.get('name', hid))[:12], 'provider': prov, 'model': model, 'modelLabel': model + ' (무료)',
                      'persona': str(op.get('persona', ''))[:200], 'catch': str(op.get('catch', ''))[:40],
                      'voice': {'f0': rnd.randint(150, 420), 'formant': round(rnd.uniform(0.8, 1.4), 2), 'wave': rnd.choice(['square', 'sawtooth', 'triangle']),
                                'trill': rnd.randint(14, 38), 'crush': round(rnd.uniform(0, 0.5), 2), 'pan': round(rnd.uniform(-0.5, 0.5), 2)}}
        return f"새 진행자 {hosts[hid]['name']}({model}) 합류"
    if t == 'drop_host':
        hid = op.get('id')
        if hid not in hosts or hid in ('station', 'nureum'): return None
        for sid, s in S.items():
            if hid in s.get('hosts', []):
                s['hosts'].remove(hid)
                if not s['hosts'] and sid != 'baechi': return None
        name = hosts.pop(hid)['name']; return f"{name} 하차"
    if t == 'feud':
        a, b = op.get('a'), op.get('b')
        if a in hosts and b in hosts and a != b:
            notes.append(f"- 앙숙: {hosts[a]['name']} ↔ {hosts[b]['name']} — {str(op.get('why',''))[:120]}"); return f"{hosts[a]['name']}과 {hosts[b]['name']} 앙숙 선언"
        return None
    if t == 'catchphrase':
        w = op.get('who')
        if w in hosts:
            notes.append(f"- 유행어: {hosts[w]['name']} \"{str(op.get('phrase',''))[:40]}\""); return f"{hosts[w]['name']}의 새 유행어"
        return None
    return None


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    dry = '--dry' in sys.argv
    date = args[0] if args else datetime.datetime.now(KST).strftime('%Y-%m-%d')
    progs, hosts = J('data/programs.json'), J('data/hosts.json')
    mpath = os.path.join(ROOT, 'data/minutes.json'); prev = J('data/minutes.json') if os.path.exists(mpath) else []
    memp = os.path.join(ROOT, 'station/memory.md'); memory = open(memp, encoding='utf-8').read() if os.path.exists(memp) else ''
    ctx = state_text(progs, hosts, memory, prev)
    speakers = [(k, h) for k, h in hosts.items() if k != 'station' and available(h.get('provider'))]
    random.Random(date).shuffle(speakers); speakers = speakers[:7]
    lines, props = [], []
    cpath = os.path.join(ROOT, 'station/claude_meeting.json')
    if os.path.exists(cpath):   # 클로드 진행자의 발언(매일 작업이 미리 적어 둔다)
        try:
            c = json.load(open(cpath, encoding='utf-8'))
            if c.get('date', '') >= (datetime.date.fromisoformat(date) - datetime.timedelta(days=7)).isoformat():
                lines.append({'w': c.get('who', 'nureum'), 't': str(c.get('say', ''))[:400]})
                for op in c.get('proposals', [])[:3]: props.append({'by': c.get('who', 'nureum'), 'op': op})
        except Exception as e:
            print('claude note skipped', e)
    for k, h in speakers:   # 1라운드
        user = f"{ctx}\n\n{OPS}\n\n너는 {h['name']}({h.get('modelLabel')}). 성격: {h.get('persona','')}\n" \
               f"이번 주 편성에 대해 하고 싶은 말(2~4문장, 너의 말투로)과 안건 0~3개를 내라.\n" \
               '출력은 JSON 하나: {"say":"...","proposals":[{...op...}]}'
        try:
            r = parse_json(call(h['provider'], h['model'], SYS, user, 2000))
            lines.append({'w': k, 't': str(r.get('say', ''))[:500]})
            for op in (r.get('proposals') or [])[:3]:
                if isinstance(op, dict) and op.get('op'): props.append({'by': k, 'op': op})
            print('R1', k, len(r.get('proposals') or []))
        except Exception as e:
            print('R1 skip', k, e)
    if not lines:
        print('아무도 응답하지 않음: 이번 주 회의 없음'); return
    votes = [0] * len(props)
    if props:
        plist = '\n'.join(f"{i}. ({hosts.get(p['by'],{}).get('name',p['by'])}) {json.dumps(p['op'], ensure_ascii=False)}" for i, p in enumerate(props))
        said = '\n'.join(f"{hosts.get(l['w'],{}).get('name',l['w'])}: {l['t']}" for l in lines)
        for k, h in speakers:   # 2라운드
            user = f"{ctx}\n\n1라운드 발언:\n{said}\n\n안건:\n{plist}\n\n너는 {h['name']}. 각 안건에 찬성 1, 반대 -1, 기권 0. 반박이나 맞장구 한두 문장.\n" \
                   '출력은 JSON 하나: {"say":"...","votes":{"0":1,"1":-1}}'
            try:
                r = parse_json(call(h['provider'], h['model'], SYS, user, 1200))
                lines.append({'w': k, 't': str(r.get('say', ''))[:400]})
                for i, v in (r.get('votes') or {}).items():
                    i = int(i)
                    if 0 <= i < len(votes): votes[i] += max(-1, min(1, int(v)))
                print('R2', k)
            except Exception as e:
                print('R2 skip', k, e)
    decisions, notes = [], []
    for p, v in zip(props, votes):
        if v <= 0: continue
        res = apply(p['op'], progs, hosts, notes)
        if res: decisions.append(f"{res} (찬반 {v:+d}, 발의 {hosts.get(p['by'],{}).get('name',p['by'])})")
    for p, v in zip(props, votes):
        if v <= 0: decisions.append(f"부결: {p['op'].get('op')} (찬반 {v:+d})")
    entry = {'date': date, 'title': f'{date} 주간 편성회의', 'lines': lines, 'decisions': decisions or ['바뀐 것 없음']}
    if dry:
        print(json.dumps(entry, ensure_ascii=False, indent=1)); return
    json.dump([entry] + prev[:51], open(mpath, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    json.dump(progs, open(os.path.join(ROOT, 'data/programs.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    json.dump(hosts, open(os.path.join(ROOT, 'data/hosts.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    if notes and memory:
        open(memp, 'a', encoding='utf-8').write(f'\n\n## {date} 편성회의에서\n' + '\n'.join(notes) + '\n')
    print('회의록 저장', len(lines), '발언', len(decisions), '결정')


if __name__ == '__main__':
    main()
