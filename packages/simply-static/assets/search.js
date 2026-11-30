'use strict';

(async function initializeSearch() {
  const form = document.querySelector('[data-static-search]');
  if (!form) return;
  const input = form.querySelector('input');
  const results = document.querySelector('[data-search-results]');
  const status = document.querySelector('[data-search-status]');
  let index;
  try {
    const response = await fetch(new URL('static-search.json', document.baseURI));
    if (!response.ok) throw new Error('Search index unavailable');
    index = await response.json();
  } catch {
    status.textContent = '搜索索引加载失败，请稍后重试。';
    return;
  }
  const search = () => {
    const query = input.value.trim().toLocaleLowerCase();
    results.replaceChildren();
    if (!query) {
      status.textContent = '请输入搜索词。';
      return;
    }
    const terms = query.split(/\s+/);
    const matches = index.filter(page => {
      const content = (page.title + ' ' + page.text).toLocaleLowerCase();
      return terms.every(term => content.includes(term));
    }).sort((a, b) => Number(b.title.toLocaleLowerCase().includes(query)) -
      Number(a.title.toLocaleLowerCase().includes(query)));
    status.textContent = `找到 ${matches.length} 个结果。`;
    for (const page of matches.slice(0, 100)) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.textContent = page.title || page.url;
      const url = new URL(page.url, document.baseURI);
      if (!['http:', 'https:'].includes(url.protocol)) continue;
      link.href = url.href;
      const snippet = document.createElement('p');
      const match = page.text.toLocaleLowerCase().indexOf(terms[0]);
      const start = Math.max(0, match - 60);
      snippet.textContent = (start ? '…' : '') + page.text.slice(start, start + 240);
      item.append(link, snippet);
      results.append(item);
    }
  };
  form.addEventListener('submit', event => {
    event.preventDefault();
    search();
  });
  input.addEventListener('input', search);
  input.value = new URL(location.href).searchParams.get('q') || '';
  search();
})();
