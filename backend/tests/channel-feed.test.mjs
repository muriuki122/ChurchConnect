import assert from 'node:assert/strict';
import { resolveChannelFeed, normaliseChannelInput, isPrivateHost } from '../src/channel-feed.js';

const response = (body, type = 'text/html; charset=utf-8', status = 200) => new Response(body, {
  status,
  headers: { 'content-type': type },
});

const rss = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015">
  <title>Kids Church</title>
  <entry>
    <yt:videoId>abc123XYZ</yt:videoId>
    <title>David and Goliath</title>
    <published>2026-11-01T10:00:00Z</published>
    <author><name>Kids Church</name></author>
  </entry>
  <entry>
    <yt:videoId>def456XYZ</yt:videoId>
    <title>Noah and the Ark</title>
    <published>2026-10-25T10:00:00Z</published>
    <author><name>Kids Church</name></author>
  </entry>
</feed>`;

const youtubePage = `<!doctype html><html><head>
  <meta property="og:title" content="Kids Church">
  <meta property="og:image" content="https://example.com/kids.jpg">
  <meta property="og:url" content="https://www.youtube.com/@KidsChurch">
</head><body><script>window.x={"externalId":"UCabcdefghijklmnopqrstuv"}</script></body></html>`;

const fakeFetch = async (url) => {
  const text = String(url);
  if (text.includes('feeds/videos.xml?channel_id=UCabcdefghijklmnopqrstuv')) return response(rss, 'application/atom+xml');
  if (text.includes('youtube.com/@KidsChurch')) return response(youtubePage);
  if (text.includes('example.org/kids')) return response(`<!doctype html><html><head>
      <meta property="og:title" content="Example Kids">
      <meta property="description" content="Bible stories for children">
    </head><body>
      <a href="/kids/story-one">The Good Shepherd story</a>
      <a href="/kids/video-two">Watch the creation cartoon</a>
      <a href="/about">About us</a>
    </body></html>`);
  if (text.includes('facebook.com/example')) return response('<html><head><title>Example Page</title></head><body>Login</body></html>');
  if (text.includes('redirect.example')) return new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/private' } });
  throw new Error('Unexpected URL: ' + text);
};

assert.equal(isPrivateHost('127.0.0.1'), true);
assert.equal(isPrivateHost('192.168.4.2'), true);
assert.equal(isPrivateHost('www.youtube.com'), false);
assert.throws(() => normaliseChannelInput('https://localhost/feed'), /Private and local/);

const youtube = await resolveChannelFeed('@KidsChurch', { fetchImpl: fakeFetch });
assert.equal(youtube.provider, 'youtube');
assert.equal(youtube.channel.title, 'Kids Church');
assert.equal(youtube.items.length, 2);
assert.equal(youtube.items[0].videoId, 'abc123XYZ');
assert.equal(youtube.items[0].title, 'David and Goliath');
assert.match(youtube.items[0].thumbnail, /abc123XYZ/);

const generic = await resolveChannelFeed('https://example.org/kids', { fetchImpl: fakeFetch });
assert.equal(generic.provider, 'generic');
assert.equal(generic.channel.title, 'Example Kids');
assert.equal(generic.items.length, 2);
assert.ok(generic.items.some((item) => item.title.includes('Good Shepherd')));

const facebook = await resolveChannelFeed('https://facebook.com/example', { fetchImpl: fakeFetch });
assert.equal(facebook.provider, 'facebook');
assert.equal(facebook.items.length, 0);
assert.match(facebook.note, /does not expose/);

await assert.rejects(
  () => resolveChannelFeed('https://redirect.example/channel', { fetchImpl: fakeFetch }),
  (error) => error.status === 400 && /Private and local/.test(error.message)
);

console.log('channel-feed tests passed');
