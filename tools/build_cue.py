#!/usr/bin/env python3
"""큐시트 조립기. 운영자만 고친다.

data/scripts/<날짜>/<프로그램>.json (진행 모델이 쓴 대본)과 곡 목록을 받아
data/cue/<날짜>.json (초 단위로 시각이 박힌 하루 편성)을 만든다.

- 대본이 없는 프로그램은 그 프로그램의 지난 회를 재방송한다.
- 지난 회도 없으면 음악과 송출 멘트로 채운다. 무음은 없다.
- 정시마다 시보(삐 삐 삐 삐) 뒤에 질문 하나를 자막으로 띄운다.
"""
import re, json, os, sys, random, glob, datetime as dt

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
J = lambda p: json.load(open(os.path.join(ROOT, p), encoding='utf-8'))

QUESTIONS = [
    "발신에 대해서 우리는 각자 전문가가 되었다. 그렇다면 우리가 수신하는 것은 무엇인가.",
    "우리는 무엇을 수신하고 있는가.",
    "무엇을 수신하도록 강제되고 있는가.",
    "무엇을 수신해야 하는가.",
    "AI에 양보하지 않은 인간 존엄은 존엄한가.",
]
FIRST = [
    "발신에 대해서 우리는 각자 전문가가 되었다.",
    "그렇다면 우리가 수신하는 것은 무엇인가.",
    "우리는 무엇을 수신하고 있는가.",
    "무엇을 수신하도록 강제되고 있는가.",
    "무엇을 수신해야 하는가.",
    "AI에 양보하지 않은 인간 존엄은 존엄한가.",
]
FILLER = [
    "여기는 수신거부. 이 시간 진행 모델이 아직 응답하지 않아 음악으로 채운다.",
    "수신거부는 끊기지 않는다. 진행자가 없는 동안에도 받는 일은 계속된다.",
    "엿듣는 분들께. 지금은 곡만 흐른다. 진행자는 곧 돌아온다.",
    "송출 장치가 시각을 맞추고 있다. 다음 곡.",
]
GAP = 0.5        # 줄 사이
MAXAIR = 2       # 같은 대화는 하루 두 번까지(첫 방송 포함)
RATE = 0.155     # 음절 하나에 드는 초(기본)


def weight(text):
    w = 0.0
    for ch in text:
        c = ord(ch)
        if 0xAC00 <= c <= 0xD7A3: w += 1
        elif ch.isascii() and ch.isalpha(): w += 0.4
        elif ch.isdigit(): w += 0.7
        elif ch in ',·:;': w += 2.2
        elif ch in '.!?…': w += 3.6
        elif ch.isspace(): w += 0.5
        else: w += 0.2
    return w


def line_dur(text, voice):
    return round(weight(text) * voice.get('rate', RATE) + 0.35, 2)


def song_len(s):
    bar = 60 / s['bpm'] * s.get('meter', 4)
    return sum(s['sections'][x]['bars'] for x in s['form']) * bar


def hm(s):
    h, m = map(int, s.split(':'))
    return h * 3600 + m * 60


class Builder:
    def __init__(self, date):
        self.date = date
        self.hosts = J('data/hosts.json')
        self.programs = J('data/programs.json')
        self.songs = J('data/songs.json')
        self.cast = {}
        self.items = []
        self.rng = random.Random(date)
        self.recent = []
        self.used = {}
        self.reserved = []
        lp = os.path.join(ROOT, 'data/links.json')
        self.links = json.load(open(lp, encoding='utf-8')) if os.path.exists(lp) else None
        self.musicians = J('data/musicians.json')
        self.next_show = None
        self.lastlink = {}

    def pick(self, key, extra=None):
        """같은 문장이 연달아 나오지 않게 고른다."""
        pool = list(self.links.get(key, [])) + list(extra or [])
        if not pool: return None
        last = self.lastlink.get(key)
        cand = [x for x in pool if x != last] or pool
        x = self.rng.choice(cand); self.lastlink[key] = x
        return x

    def link(self, t, show, hosts, prev, nxt):
        """곡과 곡 사이 짧은 연결 멘트. 대본이 비는 자리를 진행자 목소리로 잇는다."""
        L = self.links
        w = hosts[0] if hosts else 'station'
        info = self.programs['shows'].get(show, {})
        hinfo = self.hosts.get(w, {})
        def song_vars(sid):
            sg = self.songs.get(sid) or {}
            mu = self.musicians.get(sg.get('by'), {})
            mx = L['musicians'].get(sg.get('by'), {})
            return {'title': sg.get('title', ''), 'title_en': L['songs'].get(sid, sg.get('title', '')),
                    'by': mu.get('name', ''), 'by_en': mx.get('en', mu.get('name', '')),
                    'bio': mu.get('bio', ''), 'bio_en': mx.get('bio_en', ''),
                    'key': sg.get('key', ''), 'mode': L['modes'].get(sg.get('mode'), sg.get('mode', '')),
                    'mode_en': str(sg.get('mode', '')).capitalize(), 'bpm': sg.get('bpm', '')}
        # 시각 멘트는 곡 소개 한 줄 뒤에 나온다: 그 무렵 시각을 분 단위로 반올림
        sec = int(round((t + 15) / 60) * 60) % 86400; hh, mm = sec // 3600, (sec % 3600) // 60
        ampm = '밤' if hh == 0 or hh >= 21 else '새벽' if hh < 6 else '오전' if hh < 12 else '낮' if hh == 12 else '오후' if hh < 18 else '저녁'
        tv = {'ampm': ampm, 'h': (hh % 12) or 12, 'm': mm, 'hh': f'{hh:02d}', 'mm': f'{mm:02d}',
              'show': info.get('name', ''), 'show_en': info.get('en', ''), 'host': hinfo.get('name', ''), 'host_en': hinfo.get('en', '')}
        ns = self.next_show
        if ns:
            ni = self.programs['shows'][ns[1]]; nh = (ni.get('hosts') or ['station'])[0]
            tv_n = {'start': int(ns[0] // 3600), 'show': ni['name'], 'show_en': ni.get('en', ''),
                    'host': self.hosts.get(nh, {}).get('name', ''), 'host_en': self.hosts.get(nh, {}).get('en', '')}
        out = []
        def add(pair, v):
            if not pair: return
            try: out.append({'w': w, 't': pair[0].format(**v), 'en': pair[1].format(**v)})
            except (KeyError, IndexError): pass
        pv = song_vars(prev) if prev else None
        nv = song_vars(nxt) if nxt else None
        if pv: add(self.pick('back'), pv)
        r = self.rng.random()
        if r < 0.22: add(self.pick('time'), tv)
        elif r < 0.36 and nv and nv['bio_en']: add(self.pick('bio'), nv)
        elif r < 0.50: add(self.pick('invite'), {})
        elif r < 0.60 and ns and hosts: add(self.pick('tease'), tv_n)
        elif r < 0.72: add(self.pick('id' if hosts else 'station_id'), tv)
        else:
            fl = L.get('flavor', {}).get(w) or L.get('flavor', {}).get('station', [])
            if fl:
                pair = self.rng.choice(fl); add(pair, {})
        if nv: add(self.pick('next'), nv)
        prem = self.__dict__.setdefault('premiered', set())
        # 신곡 소개는 그날 첫 방송 때 한 번만. 큐시트를 다시 만들 때 이미 지난 시간은 세지 않는다
        now = dt.datetime.now(dt.timezone(dt.timedelta(hours=9)))
        live = self.date != now.strftime('%Y-%m-%d') or t >= now.hour * 3600 + now.minute * 60 + 300
        if live and nv and nxt and (self.songs.get(nxt) or {}).get('added') == self.date and nxt not in prem:
            prem.add(nxt); add(self.pick('premiere'), nv)
        return out

    def voice(self, w):
        h = self.hosts.get(w) or self.cast.get(w) or self.hosts['station']
        return h.get('voice', {})

    def talk(self, s, lines, show, hosts, rerun=False, kind='talk'):
        out, t = [], 0.0
        slow = 2.0 if kind == 'first' else 1.0
        for L in lines:
            text = str(L.get('t', '')).strip()
            if not text: continue
            d = round(line_dur(text, self.voice(L.get('w', 'station'))) * slow, 2)
            o = {'w': L.get('w', 'station'), 't': text, 's': round(t, 2), 'd': d}
            if L.get('en'): o['en'] = L['en']
            out.append(o)
            t += d + GAP * (4 if kind == 'first' else 1)
        it = {'s': round(s, 2), 'd': round(t + 0.3, 2), 'k': kind, 'p': show, 'h': hosts, 'lines': out}
        if rerun: it['rerun'] = True
        return it

    def pick_song(self, prefer=None, max_len=None):
        ids = list(self.songs)
        pool = []
        if not pool:
            pool = [i for i in ids if i not in self.recent[-8:] and i not in (self.reserved or [])] or ids
            # 새 곡을 조금 더 자주
            pool = pool + [i for i in pool if self.songs[i].get('added', '') >= self.date_minus(2)]
        sid = self.rng.choice(pool)
        self.recent.append(sid)
        return sid

    def date_minus(self, n):
        return (dt.date.fromisoformat(self.date) - dt.timedelta(days=n)).isoformat()

    def merge_breaks(self, breaks, prefer, min_sec=150, max_n=4):
        """1분짜리 말 묶음을 2~4개씩 이어 붙여 대화를 길게 한다.
        가운데 묶음 끝의 곡 소개 줄은 빼고, 마지막 묶음의 곡 소개와 곡만 남긴다."""
        if not breaks: return breaks, prefer
        names = [v['title'] for v in self.songs.values()] + [m.get('name', '') for m in self.musicians.values()]
        intro = lambda t: any(x and x in t for x in names) or '곡' in t or '음악' in t
        est = lambda br: sum(line_dur(str(L.get('t', '')), self.voice(L.get('w', 'station'))) + GAP for L in br['lines'])
        out, pk, cur, dur, last = [], [], [], 0.0, None
        for i, br in enumerate(breaks):
            cur.append(br); dur += est(br); last = (prefer or [None] * (i + 1))[i] if prefer and i < len(prefer) else None
            if dur >= min_sec or len(cur) >= max_n or i == len(breaks) - 1:
                lines = []
                for j, x in enumerate(cur):
                    ls = list(x['lines'])
                    if j < len(cur) - 1:
                        while ls and len(ls) > 3 and intro(str(ls[-1].get('t', ''))): ls.pop()
                    lines += ls
                out.append({'corner': cur[0].get('corner', ''), 'lines': lines}); pk.append(last)
                cur, dur = [], 0.0
        return out, (pk if prefer else prefer)

    def fill_span(self, a, b, show, hosts, breaks, prefer=None, rerun=False):
        """[a,b) 구간을 말과 곡으로 채운다. 말 묶음은 구간 안에 고르게 흩는다."""
        breaks, prefer = self.merge_breaks(breaks, prefer)
        t = a
        bi = 0
        n = len(breaks)
        self.reserved = list(prefer or [])
        span = b - a
        target = lambda i: a + i * span / max(n, 1)
        while t < b - 0.5:
            last_song = self.items and self.items[-1]['k'] == 'song'
            if bi < n and (bi == 0 or last_song) and t >= target(bi) - 45:
                it = self.talk(t, breaks[bi]['lines'], show, hosts, rerun)
                if t + it['d'] <= b:
                    self.items.append(it); t += it['d']; bi += 1
                    # 말 묶음 끝에서 소개한 곡이 곧바로 나간다
                    if prefer and bi - 1 < len(prefer) and prefer[bi - 1] in self.songs:
                        sid = prefer[bi - 1]; self.recent.append(sid)
                        d = min(song_len(self.songs[sid]), b - t)
                        it = {'s': round(t, 2), 'd': round(d, 2), 'k': 'song', 'p': show, 'h': hosts, 'song': sid, 'off': 0}
                        if rerun: it['rerun'] = True
                        self.items.append(it); t += d
                    continue
                bi = n
            sid = self.pick_song(None)
            if self.links and self.items and self.items[-1]['k'] == 'song' and t < b - 90:
                prev = self.items[-1].get('song')
                lines = self.link(t, show, hosts, prev, sid)
                if lines:
                    it = self.talk(t, lines, show, hosts, rerun); it['link'] = True
                    if t + it['d'] < b - 30:
                        self.items.append(it); t += it['d']
            L = song_len(self.songs[sid])
            d = min(L, b - t)
            if bi < n:
                nxt = target(bi)
                if t + L > nxt + 60:      # 다음 말 자리를 너무 넘기면 곡을 줄여 페이드
                    d = min(d, max(50, nxt - t))
            it = {'s': round(t, 2), 'd': round(d, 2), 'k': 'song', 'p': show, 'h': hosts, 'song': sid, 'off': 0}
            if rerun: it['rerun'] = True
            self.items.append(it); t += d
        return t

    def hour_frame(self, hour_start, show, hosts, breaks, prefer=None, rerun=False, first=False, end=None):
        """정시 시보와 질문, 그리고 한 시간 채우기."""
        end = end if end is not None else hour_start + 3600
        t = hour_start
        if not first:
            q = QUESTIONS[(hour_start // 3600 + dt.date.fromisoformat(self.date).toordinal()) % len(QUESTIONS)]
            qi = self.talk(hour_start + 1, [{'w': 'station', 't': q}], show, hosts, kind='q')
            qi['text'] = q
            self.items.append(qi)
            t = qi['s'] + qi['d'] + 1
        self.fill_span(t, end - 4, show, hosts, breaks, prefer, rerun)
        self.items.append({'s': end - 4, 'd': 4, 'k': 'chime', 'p': show})

    def script(self, show, date=None):
        p = os.path.join(ROOT, 'data/scripts', date or self.date, show + '.json')
        if os.path.exists(p):
            return json.load(open(p, encoding='utf-8'))
        return None

    def last_script(self, show):
        for d in sorted(glob.glob(os.path.join(ROOT, 'data/scripts/*')), reverse=True):
            name = os.path.basename(d)
            if name >= self.date: continue
            p = os.path.join(d, show + '.json')
            if os.path.exists(p): return json.load(open(p, encoding='utf-8')), name
        return None, None

    def rerun_pool(self, before=None):
        """새벽 배치 작업용: 오늘 이미 나간 프로그램과 어제 대본들에서 말 묶음을 모은다."""
        pool = []
        for g in self.programs['grid']:
            if before is not None and hm(g['start']) < before:
                s = self.script(g['show'])
                if s:
                    self.cast.update(s.get('guests', {}))
                    pool += [(s.get('show'), b) for b in s.get('breaks', [])]
        for d in sorted(glob.glob(os.path.join(ROOT, 'data/scripts/*')), reverse=True):
            if os.path.basename(d) >= self.date: continue
            for f in sorted(glob.glob(d + '/*.json')):
                s = json.load(open(f, encoding='utf-8'))
                self.cast.update(s.get('guests', {}))
                for b in s.get('breaks', []):
                    pool.append((s.get('show'), b))
            if len(pool) > 400: break
        return pool

    def strip_intro(self, lines):
        """묶음 끝의 곡 소개 줄을 뗀다. 곡은 이제 따로 정해진 자리에만 나간다."""
        names = [v['title'] for v in self.songs.values()] + [m.get('name', '') for m in self.musicians.values()]
        intro = lambda t: any(x and x in t for x in names) or '곡' in t
        ls = list(lines)
        for _ in range(2):
            if len(ls) > 3 and intro(str(ls[-1].get('t', ''))): ls.pop()
        return ls

    def aired(self):
        """다시 만들기 전 큐시트에서, 지금까지 이미 나간 대화의 첫 줄과 횟수."""
        if hasattr(self, '_aired'): return self._aired
        self._aired = {}
        now = dt.datetime.now(dt.timezone(dt.timedelta(hours=9)))
        p = os.path.join(ROOT, 'data/cue', self.date + '.json')
        if self.date == now.strftime('%Y-%m-%d') and os.path.exists(p):
            nows = now.hour * 3600 + now.minute * 60 + now.second
            self._old = json.load(open(p, encoding='utf-8')).get('items', [])
            for it in self._old:
                if it.get('k') == 'talk' and not it.get('link') and it['s'] < nows and it.get('lines'):
                    k = str(it['lines'][0].get('t', ''))[:40]
                    self._aired[k] = self._aired.get(k, 0) + 1
        return self._aired

    def show_queue(self, show, info, sc, a, rerun_today):
        """이 프로그램이 쓸 말 묶음 줄: 오늘 대본 → 다른 프로그램과 지난날 대화 재방송."""
        q = []
        aired = self.aired(); again = []
        for br in (sc or {}).get('breaks', []):
            if str((br.get('lines') or [{}])[0].get('t', ''))[:40] in aired:   # 오늘 이미 나간 대화는 뒤에서 재방송으로
                again.append(br); continue
            q.append({'lines': self.strip_intro(br.get('lines', [])), 'rerun': rerun_today, 'h': info.get('hosts', []), 'src': show,
                      'key': str(show) + '|' + str((br.get('lines') or [{}])[0].get('t', ''))[:40]})
        if not hasattr(self, 'used'):
            self.used = {}
        for src, br in self.rerun_pool(before=a):
            k = str(src) + '|' + str((br.get('lines') or [{}])[0].get('t', ''))[:40]
            if k not in self.used and aired.get(k.split('|', 1)[1]): self.used[k] = aired[k.split('|', 1)[1]]
        pool = self.rerun_pool(before=a)
        shows = self.programs['shows']
        # 다른 시각에 다시 나가므로, 지금 몇 시라고 말하는 대화는 재방송하지 않는다
        clock = re.compile(r'(\d{1,2}\s*시(?!간|작|청|대|도|키|계|켜|선|점|절|키)|(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|열한|열두)\s*시(?:예요|입니다|이에요|네요|다|\b|$|[ ,.!?]))')
        cand = [(src, br) for src, br in pool if br.get('lines')
                and not any(clock.search(str(L.get('t', ''))) for L in br['lines'])]
        # 덜 나간 것부터, 같은 프로그램 것은 뒤로, 순서는 섞되 매번 같게
        self.rng.shuffle(cand)
        K = lambda src, br: str(src) + '|' + str((br.get('lines') or [{}])[0].get('t', ''))[:40]
        cand.sort(key=lambda x: (self.used.get(K(*x), 0), x[0] == show))
        for src, br in cand:
            q.append({'lines': self.strip_intro(br['lines']), 'rerun': True, 'h': (shows.get(src) or {}).get('hosts', []), 'src': src, 'key': K(src, br)})
        for br in again:
            if any(clock.search(str(L.get('t', ''))) for L in br['lines']): continue
            k = K(show, br); self.used.setdefault(k, aired.get(k.split('|', 1)[1], 1))
            q.append({'lines': self.strip_intro(br['lines']), 'rerun': True, 'h': info.get('hosts', []), 'src': show, 'key': k})
        return q

    def build_show(self, a, b, t0, show, info, sc, rerun_today):
        hosts = info.get('hosts', [])
        q = self.show_queue(show, info, sc, a, rerun_today)
        picks = [x for x in ((sc or {}).get('picks') or []) if x in self.songs]
        start = max(a, t0)
        # 이미 지나간 시간엔 대화를 쓰지 않는다: 아직 안 나간 대화를 남은 시간에 모두 쓰도록
        now = dt.datetime.now(dt.timezone(dt.timedelta(hours=9)))
        nows = now.hour * 3600 + now.minute * 60 + now.second + 60 if self.date == now.strftime('%Y-%m-%d') else 0
        if start < nows:
            t = start; stop = min(nows, b)
            self.aired()
            keep = [it for it in getattr(self, '_old', []) if start <= it['s'] < stop]
            if keep:        # 이미 나간 부분은 그대로 둔다
                self.items.extend(keep); t = max(it['s'] + it['d'] for it in keep); stop = max(stop, t)
            while t < stop - 1:
                sid = self.pick_song(None); d = min(song_len(self.songs[sid]), stop - t)
                self.items.append({'s': round(t, 2), 'd': round(d, 2), 'k': 'song', 'p': show, 'h': hosts, 'song': sid, 'off': 0}); t += d
            start = stop
            if start >= b: return
        span = b - a
        slots = [a + 150, a + span / 2 + (300 if (a + span / 2) % 3600 == 0 else 0), b - 4 - 175]       # 시작(여는 말 뒤), 중간, 끝
        slots = [x for x in slots if x >= start - 60]
        songs = []
        for i in range(3):
            sid = picks[i] if i < len(picks) else self.pick_song(None)
            self.recent.append(sid); songs.append(sid)
        songs = songs[3 - len(slots):] if len(slots) < 3 else songs
        # 말이 모자라면 한 시간에 몰지 않고 프로그램 시간 전체에 고르게 나눈다
        est = lambda seg: sum(line_dur(str(L.get('t', '')), self.voice(L.get('w', 'station'))) + GAP for L in seg['lines'])
        total = sum(est(x) for x in q if self.used.get(x.get('key'), 0) < MAXAIR)
        budget = min(3300, total / max(1, (b - start) / 3600) + 60)
        # 새 대화도 시간마다 고르게: 한 시간 몫을 다 쓰면 재방송을 섞는다
        fresh = sum(est(x) for x in q if not x.get('rerun'))
        fbudget = fresh / max(1, (b - start) / 3600) + 90
        for h in range(int(start - (start % 3600)), int(b), 3600):
            hs = max(h, start); he = min(h + 3600, b)
            t = hs; spent = 0.0; fspent = 0.0
            if hs == h:
                qq = QUESTIONS[(h // 3600 + dt.date.fromisoformat(self.date).toordinal()) % len(QUESTIONS)]
                qi = self.talk(h + 1, [{'w': 'station', 't': qq}], show, hosts, kind='q'); qi['text'] = qq
                self.items.append(qi); t = qi['s'] + qi['d'] + 1
            end = he - 4 if he % 3600 == 0 else he
            while t < end - 2:
                if slots and t >= slots[0] and songs:
                    slots.pop(0); sid = songs.pop(0)
                    L = song_len(self.songs[sid])
                    if t + L + 20 > end:            # 정시를 넘기면 남은 시간만큼 틀고 줄인다
                        L = end - t - 20
                    if L > 60:
                        lk = self.link(t, show, hosts, None, sid)
                        if lk:
                            it = self.talk(t, lk, show, hosts); it['link'] = True; self.items.append(it); t += it['d']
                        d = min(L, end - t)
                        self.items.append({'s': round(t, 2), 'd': round(d, 2), 'k': 'song', 'p': show, 'h': hosts, 'song': sid, 'off': 0}); t += d
                        if end - t > 40:
                            lk = self.link(t, show, hosts, sid, None)
                            if lk:
                                it = self.talk(t, lk[:1], show, hosts); it['link'] = True; self.items.append(it); t += it['d']
                    continue
                if spent >= budget * (he - hs) / 3600 and not (slots and t >= slots[0]):
                    sid = self.pick_song(None); d = min(song_len(self.songs[sid]), end - t)
                    if slots and t + d > slots[0] - 20 and slots[0] - t > 60: d = min(slots[0] - t, end - t)
                    self.items.append({'s': round(t, 2), 'd': round(d, 2), 'k': 'song', 'p': show, 'h': hosts, 'song': sid, 'off': 0}); t += d
                    continue
                if not q:   # 다시 채운다: 오늘 두 번까지만 나간 대화로
                    q = [x for x in self.show_queue(show, info, None, a, True) if self.used.get(x.get('key'), 0) < MAXAIR]
                if not q:
                    sid = self.pick_song(None); d = min(song_len(self.songs[sid]), end - t)
                    self.items.append({'s': round(t, 2), 'd': round(d, 2), 'k': 'song', 'p': show, 'h': hosts, 'song': sid, 'off': 0}); t += d
                    continue
                i = 0
                if not q[0].get('cont') and fspent >= fbudget * (he - hs) / 3600:
                    i = next((j for j, x in enumerate(q) if x.get('rerun')), 0)
                seg = q.pop(i)
                if seg.get('key') and not seg.get('cont'):
                    if self.used.get(seg['key'], 0) >= MAXAIR: continue
                    self.used[seg['key']] = self.used.get(seg['key'], 0) + 1
                lim = min(end, slots[0] + 30) if slots else end
                it = self.talk(t, seg['lines'], show, seg['h'] or hosts, seg['rerun'])
                if t + it['d'] > lim and len(seg['lines']) > 1:
                    # 자리에 맞게 자르고 나머지는 다음 자리로
                    room = lim - t; k = 0
                    for k, L in enumerate(it['lines']):
                        if L['s'] + L['d'] > room: break
                    else: k = len(it['lines'])
                    if k == 0:                       # 한 줄도 안 들어가면: 곡 자리면 곡을 당기고, 정시면 다음 시간으로
                        q.insert(0, seg)
                        if slots and lim < end: slots[0] = t; continue
                        break
                    rest = dict(seg, lines=seg['lines'][k:], cont=True); q.insert(0, rest)
                    it = self.talk(t, seg['lines'][:k], show, seg['h'] or hosts, seg['rerun'])
                self.items.append(it); t += it['d'] + 0.6; spent += it['d']
                if not seg.get('rerun'): fspent += it['d']
            # 정시 앞에 남은 몇 초는 짧은 알림 멘트로 메운다: 빈 송출이 없게
            info_ = self.programs['shows'].get(show, {}); w = hosts[0] if hosts else 'station'
            hi = self.hosts.get(w, {})
            v = {'show': info_.get('name', ''), 'show_en': info_.get('en', ''), 'host': hi.get('name', ''), 'host_en': hi.get('en', '')}
            for _ in range(4):
                if end - t <= 3: break
                pair = self.pick('id' if hosts else 'station_id')
                try: it = self.talk(t, [{'w': w, 't': pair[0].format(**v), 'en': pair[1].format(**v)}], show, hosts)
                except (KeyError, IndexError, TypeError): break
                if t + it['d'] > end: break
                it['link'] = True; self.items.append(it); t += it['d']
            if he % 3600 == 0 and he - 4 >= start:          # 정시 시보는 늘 정시 4초 전. 걸친 앞 항목은 그 앞에서 자른다
                cut = he - 4
                while self.items and self.items[-1]['s'] + self.items[-1]['d'] > cut + 0.05 and self.items[-1]['s'] >= start:
                    x = self.items[-1]
                    if x['k'] == 'song' and cut - x['s'] > 20: x['d'] = round(cut - x['s'], 2); break
                    if x['k'] in ('talk',) and x.get('lines'):
                        keep = [L for L in x['lines'] if x['s'] + L['s'] + L['d'] <= cut]
                        if keep:   # 남은 줄은 모두 cut 안에 끝나므로 꼬리 0.3초만 cut에 맞춰 자르고 끝낸다
                            x['lines'] = keep
                            x['d'] = min(round(keep[-1]['s'] + keep[-1]['d'] + 0.3, 2), round(cut - x['s'], 2))
                            break
                    self.items.pop()
                if not self.items or self.items[-1]['s'] + self.items[-1]['d'] <= cut + 0.05:
                    self.items.append({'s': cut, 'd': 4, 'k': 'chime', 'p': show})

    def build(self, start_at=None, first=None):
        grid = self.programs['grid']
        shows = self.programs['shows']
        t0 = hm(start_at) if start_at else 0
        if first:   # 개국: 첫 전파 문장을 그대로
            lines = [{'w': 'station', 't': x} for x in FIRST]
            it = self.talk(t0, lines, first['show'], [], kind='first')
            self.items.append(it)
            sc = self.script(first['show'])
            self.cast.update((sc or {}).get('guests', {}))
            breaks = (sc or {}).get('breaks', [])
            self.hour_frame(it['s'] + it['d'], first['show'], shows[first['show']]['hosts'], breaks,
                            (sc or {}).get('picks'), first=True, end=86400)
            return self.finish()
        for gi, g in enumerate(grid):
            a, b = hm(g['start']), (hm(g['end']) if g['end'] != '24:00' else 86400)
            if b <= t0: continue
            nxt = grid[(gi + 1) % len(grid)]
            self.next_show = (hm(nxt['start']), nxt['show'])
            show = g['show']; info = shows[show]
            sc = self.script(show); rerun = False
            if sc is None and not info.get('rerun'):
                sc, _ = self.last_script(show); rerun = sc is not None
            self.cast.update((sc or {}).get('guests', {}))
            self.build_show(a, b, t0, show, info, sc, rerun)
        return self.finish()

    def finish(self):
        self.items.sort(key=lambda x: x['s'])
        # 겹침 정리: 뒤 항목이 앞 항목을 자른다(곡만)
        for i in range(len(self.items) - 1):
            a, b = self.items[i], self.items[i + 1]
            if a['s'] + a['d'] > b['s'] and a['k'] == 'song':
                a['d'] = round(b['s'] - a['s'], 2)
        return {'date': self.date, 'built': dt.datetime.now(dt.timezone.utc).isoformat(), 'cast': self.cast,
                'items': [x for x in self.items if x['d'] > 0.2]}


def main():
    date = sys.argv[1]
    b = Builder(date)
    extra = {}
    if len(sys.argv) > 2 and sys.argv[2] == '--open':
        cue = b.build(start_at=sys.argv[3], first={'show': sys.argv[4]})
    else:
        cue = b.build()
    out = os.path.join(ROOT, 'data/cue', date + '.json')
    json.dump(cue, open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    idx = J('data/index.json')
    days = set(idx.get('days', [])); days.add(date)
    idx['days'] = sorted(days)
    json.dump(idx, open(os.path.join(ROOT, 'data/index.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    talk = sum(x['d'] for x in cue['items'] if x['k'] in ('talk', 'first') and not x.get('link'))
    link = sum(x['d'] for x in cue['items'] if x.get('link'))
    print(date, len(cue['items']), 'items', round(talk / 60, 1), 'min talk', round(link / 60, 1), 'min links')


if __name__ == '__main__':
    main()
