// 한국어/영어 전환. data-en(안쪽 HTML), data-en-ph(placeholder), data-en-title(문서 제목)을 쓴다.
// 버튼 하나(#lang)로 바꾸고, 선택은 이 브라우저에만 저장한다. 처음 온 사람은 ?lang= 또는 브라우저 언어를 따른다.
(function () {
  const KEY = 'susingeobu-lang';
  const q = new URLSearchParams(location.search).get('lang');
  let saved = null; try { saved = localStorage.getItem(KEY); } catch (e) {}
  if (q === 'en' || q === 'ko') { try { localStorage.setItem(KEY, q); } catch (e) {} }
  let lang = q === 'en' || q === 'ko' ? q : saved || ((navigator.language || 'ko').toLowerCase().startsWith('ko') ? 'ko' : 'en');
  const els = () => document.querySelectorAll('[data-en],[data-en-ph]');
  function apply(l) {
    lang = l;
    document.documentElement.lang = l;
    for (const el of els()) {
      if (el.dataset.en !== undefined) {
        if (el.dataset.ko === undefined) el.dataset.ko = el.innerHTML;
        el.innerHTML = l === 'en' ? el.dataset.en : el.dataset.ko;
      }
      if (el.dataset.enPh !== undefined) {
        if (el.dataset.koPh === undefined) el.dataset.koPh = el.getAttribute('placeholder') || '';
        el.setAttribute('placeholder', l === 'en' ? el.dataset.enPh : el.dataset.koPh);
      }
    }
    const t = document.querySelector('title');
    if (t && t.dataset.enTitle) { if (!t.dataset.ko) t.dataset.ko = t.textContent; document.title = l === 'en' ? t.dataset.enTitle : t.dataset.ko; }
    const b = document.getElementById('lang');
    if (b) { b.textContent = l === 'en' ? '한국어' : 'English'; b.setAttribute('aria-label', l === 'en' ? '한국어로 보기' : 'View in English'); }
    document.dispatchEvent(new CustomEvent('langchange', { detail: l }));
  }
  window.siteLang = () => lang;
  window.tr = (ko, en) => (lang === 'en' ? en : ko);
  document.addEventListener('DOMContentLoaded', () => {
    apply(lang);
    const b = document.getElementById('lang');
    if (b) b.addEventListener('click', () => { const n = lang === 'en' ? 'ko' : 'en'; try { localStorage.setItem(KEY, n); } catch (e) {} apply(n); });
  });
})();
