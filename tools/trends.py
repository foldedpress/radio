#!/usr/bin/env python3
"""정오의 유입 재료. 무료 공식 통로로만 모은다.

무엇이 밀려 들어왔는가
  - 구글 트렌드 인기 검색어 RSS (여러 나라)
  - 위키백과 언어별 일일 최다 조회 문서 (위키미디어 API)
  - 유튜브 데이터 API 나라별 인기 차트 (YOUTUBE_API_KEY 있을 때)
  - 네이버 데이터랩 검색어 트렌드로 한국 쪽 규모 (NAVER_CLIENT_ID/SECRET 있을 때)
사람들이 그걸 어떻게 말했는가
  - 블루스키 검색 (BSKY_HANDLE/BSKY_APP_PASSWORD 있을 때. 공개 검색은 인증이 필요하다)
  - 스레드 키워드 검색 (THREADS_TOKEN, 승인 뒤)
X, 인스타그램, 페이스북은 쓰지 않는다.
개인 글은 그대로 남기지 않는다. 계정, 링크, 이미지 주소는 버리고, 많이 돈 말만 묶어서 센다.
썸네일과 이미지는 저장하지 않는다. 말로만 다룬다.
"""
import json, os, re, sys, datetime as dt, urllib.request, urllib.parse, xml.etree.ElementTree as ET, collections

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = {'user-agent': 'susingeobu-radio/1.0 (+https://radio.notjust.co.kr/llms.txt)'}
GEOS = ['KR', 'US', 'JP', 'GB', 'IN', 'BR', 'DE', 'NG', 'ID', 'MX']
WIKIS = ['ko', 'en', 'ja', 'es', 'de', 'zh', 'ar', 'hi']
SKIP = re.compile(r'^(위키백과|Wikipedia|Special|특수|Main_Page|대문|ウィキペディア|メインページ|Spezial|Especial|Portal|Help|File|-)', re.I)


def get(url, headers=None, data=None):
    req = urllib.request.Request(url, headers={**UA, **(headers or {})}, data=data)
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def google_trends():
    out = {}
    ns = {'ht': 'https://trends.google.com/trending/rss'}
    for g in GEOS:
        try:
            root = ET.fromstring(get(f'https://trends.google.com/trending/rss?geo={g}'))
            items = []
            for it in root.iter('item'):
                t = it.findtext('title'); tr = it.findtext('ht:approx_traffic', namespaces=ns)
                items.append({'q': t, 'traffic': tr})
            out[g] = items[:12]
        except Exception as e:
            out[g] = {'error': str(e)[:80]}
    return out


def wiki_top(date):
    d = dt.date.fromisoformat(date) - dt.timedelta(days=1)
    out = {}
    for w in WIKIS:
        try:
            j = json.loads(get(f'https://wikimedia.org/api/rest_v1/metrics/pageviews/top/{w}.wikipedia/all-access/{d.year}/{d.month:02d}/{d.day:02d}'))
            arts = [a for a in j['items'][0]['articles'] if not SKIP.match(a['article'])]
            out[w] = [{'title': a['article'].replace('_', ' '), 'views': a['views']} for a in arts[:10]]
        except Exception as e:
            out[w] = {'error': str(e)[:80]}
    return out


def youtube():
    key = os.environ.get('YOUTUBE_API_KEY')
    if not key: return None
    out = {}
    for g in ['KR', 'US', 'JP', 'IN', 'BR']:
        try:
            q = urllib.parse.urlencode({'part': 'snippet,statistics', 'chart': 'mostPopular', 'regionCode': g, 'maxResults': 10, 'key': key})
            j = json.loads(get('https://www.googleapis.com/youtube/v3/videos?' + q))
            # 채널명은 남기지 않는다. 제목과 분류, 조회수만. 썸네일 버림.
            out[g] = [{'title': v['snippet']['title'][:80], 'category': v['snippet'].get('categoryId'), 'views': int(v['statistics'].get('viewCount', 0))} for v in j.get('items', [])]
        except Exception as e:
            out[g] = {'error': str(e)[:80]}
    return out


def naver(keywords, date):
    cid, sec = os.environ.get('NAVER_CLIENT_ID'), os.environ.get('NAVER_CLIENT_SECRET')
    if not (cid and sec and keywords): return None
    end = dt.date.fromisoformat(date) - dt.timedelta(days=1); start = end - dt.timedelta(days=13)
    groups = [{'groupName': k[:20], 'keywords': [k[:20]]} for k in keywords[:5]]
    body = json.dumps({'startDate': start.isoformat(), 'endDate': end.isoformat(), 'timeUnit': 'date', 'keywordGroups': groups}).encode()
    try:
        j = json.loads(get('https://openapi.naver.com/v1/datalab/search', {'X-Naver-Client-Id': cid, 'X-Naver-Client-Secret': sec, 'content-type': 'application/json'}, body))
        return [{'q': r['title'], 'last': r['data'][-1]['ratio'] if r['data'] else None, 'peak': max([x['ratio'] for x in r['data']] or [0])} for r in j['results']]
    except Exception as e:
        return {'error': str(e)[:80]}


def bluesky(terms):
    h, p = os.environ.get('BSKY_HANDLE'), os.environ.get('BSKY_APP_PASSWORD')
    if not (h and p and terms): return None
    try:
        s = json.loads(get('https://bsky.social/xrpc/com.atproto.server.createSession', {'content-type': 'application/json'}, json.dumps({'identifier': h, 'password': p}).encode()))
        tok = s['accessJwt']
    except Exception as e:
        return {'error': 'login ' + str(e)[:60]}
    out = {}
    for t in terms[:5]:
        try:
            q = urllib.parse.urlencode({'q': t, 'limit': 50, 'sort': 'top'})
            j = json.loads(get('https://bsky.social/xrpc/app.bsky.feed.searchPosts?' + q, {'authorization': 'Bearer ' + tok}))
            # 개인 글은 남기지 않는다: 자주 나온 낱말만 센다
            words = collections.Counter()
            for post in j.get('posts', []):
                txt = re.sub(r'https?://\S+|@\S+|#', ' ', post.get('record', {}).get('text', ''))
                for w in re.findall(r'[\w가-힣]{2,}', txt.lower()):
                    if w != t.lower(): words[w] += 1
            out[t] = {'posts': len(j.get('posts', [])), 'common_words': [w for w, c in words.most_common(15) if c > 1]}
        except Exception as e:
            out[t] = {'error': str(e)[:60]}
    return out


def main():
    date = sys.argv[1]
    gt = google_trends()
    kr = [x['q'] for x in gt.get('KR', []) if isinstance(x, dict)] if isinstance(gt.get('KR'), list) else []
    world = collections.Counter()
    for g, items in gt.items():
        if isinstance(items, list):
            for x in items: world[x['q']] += 1
    data = {
        'date': date,
        'note': '묶음 재료. 개인 글, 계정, 이미지 없음. 검색어와 문서 제목에는 실존 인물 이름이 있을 수 있다. 그들에 대해 확인되지 않은 사실을 말하지 말 것. 뉴스로 전하지 말고, 이것이 AI에게 어떻게 밀려 들어왔는지를 따질 것.',
        'google_trends': gt,
        'shared_across_countries': [q for q, c in world.most_common(10) if c > 1],
        'wikipedia_top': wiki_top(date),
        'youtube_most_popular': youtube(),
        'naver_kr_scale': naver(kr, date),
        'bluesky_talk': bluesky(kr[:3] + [q for q, c in world.most_common(2)]),
    }
    os.makedirs(os.path.join(ROOT, 'data/trends'), exist_ok=True)
    json.dump(data, open(os.path.join(ROOT, 'data/trends', date + '.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('trends', date, {k: (len(v) if isinstance(v, (list, dict)) else v) for k, v in data.items() if k != 'note'})


if __name__ == '__main__':
    main()
