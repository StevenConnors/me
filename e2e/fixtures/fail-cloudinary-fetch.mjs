const realFetch = globalThis.fetch;

globalThis.fetch = (input, init) => new URL(input instanceof Request ? input.url : input).hostname === 'api.cloudinary.com'
  ? Promise.resolve(new Response(null, { status: 503 }))
  : realFetch(input, init);
