'use strict';

for (const container of document.querySelectorAll('.fk-comment-container[data-comment-config]')) {
  const config = JSON.parse(container.dataset.commentConfig);
  const resources = config.resources;
  delete config.resources;
  config.el = container;
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = resources.style;
  document.head.appendChild(style);
  import(resources.script).then(client => {
    container.textContent = '';
    client.init(config);
  }).catch(() => {
    container.textContent = config.loadError || '评论加载失败';
  });
}
