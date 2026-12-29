(() => {
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const inputUrl = input instanceof Request ? input.url : String(input);
    const url = new URL(inputUrl, document.baseURI);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/crypto/')) return originalFetch(input, init);
    let api;
    try {
      api = new URL(window.CryptoDeployment?.apiOrigin);
      if (api.protocol !== 'https:' && !(api.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(api.hostname))) throw new Error();
      if (api.username || api.password || /(^|\.)vercel\.app$/.test(api.hostname) || /(^|\.)shengqitw\.com$/.test(api.hostname)) throw new Error();
    } catch {
      return Promise.resolve(new Response(JSON.stringify({ error: '獨立後端尚未完成部署設定；目前沒有切回 Vercel。' }), { status: 503, headers: { 'content-type': 'application/json' } }));
    }
    const target = new URL(url.pathname + url.search, api.origin);
    const options = { ...(input instanceof Request ? { method: input.method, headers: input.headers, body: ['GET', 'HEAD'].includes(input.method) ? undefined : input.body } : {}), ...init, credentials: 'omit', mode: 'cors' };
    return originalFetch(target, options);
  };
})();
