// Resolve YouTube channels/playlists and other public channel links into one
// normalised feed: { provider, sourceUrl, channel, items, note }.
// YouTube uses its public RSS feeds. Other pages are read once for Open Graph
// metadata and links that belong to the same public channel/page.

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ITEMS = 24;
const TIMEOUT_MS = 9000;
const MAX_REDIRECTS = 3;
const FETCH_HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml,application/rss+xml,application/json;q=0.9,*/*;q=0.8',
  'accept-language': 'en',
};

export class ChannelFeedError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'ChannelFeedError';
    this.status = status;
  }
}

const clean = (value, max = 500) => String(value || '')
  .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)); } catch { return ''; }
    })
    .replace(/&#(\d+);/g, (_m, num) => {
      try { return String.fromCodePoint(parseInt(num, 10)); } catch { return ''; }
    })
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '\x22').replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ');
}

export function isPrivateHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa')) return true;
  if (host.includes(':')) {
    if (host === '::' || host === '::1') return true;
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) return true;
    const mapped = host.match(/:ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPrivateHost(mapped[1]) : false;
  }
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  const p = host.split('.').map(Number);
  if (p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true;
  if (p[0] === 169 && p[1] === 254) return true;
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
  if (p[0] === 192 && p[1] === 168) return true;
  if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
  if (p[0] === 198 && (p[1] === 18 || p[1] === 19)) return true;
  if (p[0] === 192 && p[1] === 0 && p[2] === 2) return true;
  if (p[0] === 198 && p[1] === 51 && p[2] === 100) return true;
  if (p[0] === 203 && p[1] === 0 && p[2] === 113) return true;
  return p[0] >= 224;
}

function assertPublicUrl(url) {
  if (url.protocol !== 'https:') throw new ChannelFeedError('Use a public https:// link.', 400);
  if (url.username || url.password) throw new ChannelFeedError('Links with a username or password are not supported.', 400);
  if (isPrivateHost(url.hostname)) throw new ChannelFeedError('Private and local network addresses cannot be read.', 400);
  return url;
}

export function normaliseChannelInput(raw) {
  let input = String(raw || '').trim();
  if (!input) throw new ChannelFeedError('Enter a channel or page link first.', 400);
  if (/^@[A-Za-z0-9_.-]+$/.test(input)) input = 'https://www.youtube.com/' + input;
  else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) input = 'https://' + input;
  let url;
  try { url = new URL(input); }
  catch { throw new ChannelFeedError('That is not a valid web address.', 400); }
  if (url.protocol === 'http:') url.protocol = 'https:';
  assertPublicUrl(url);
  url.hash = '';
  return url;
}

function absoluteUrl(raw, base) {
  try {
    const url = new URL(decodeHtmlEntities(raw), base);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    url.hash = '';
    return url.toString();
  } catch { return ''; }
}

async function readLimited(response, maxBytes = MAX_BYTES) {
  const declared = Number(response.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new ChannelFeedError('That page is too large to read safely.', 413);
  }
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let total = 0;
    let text = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch {}
        throw new ChannelFeedError('That page is too large to read safely.', 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  }
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new ChannelFeedError('That page is too large to read safely.', 413);
  return new TextDecoder().decode(buffer);
}

async function fetchText(rawUrl, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let current = rawUrl instanceof URL ? new URL(rawUrl.toString()) : normaliseChannelInput(rawUrl);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      assertPublicUrl(current);
      const response = await fetchImpl(current.toString(), {
        headers: FETCH_HEADERS,
        redirect: 'manual',
        signal: controller.signal,
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        if (!location) throw new ChannelFeedError('The channel link redirected without a destination.');
        current = normaliseChannelInput(new URL(location, current).toString());
        continue;
      }
      if (!response.ok) {
        const status = response.status === 403 || response.status === 429 ? 403 : 502;
        throw new ChannelFeedError('The channel host returned ' + response.status + '.', status);
      }
      const type = String(response.headers.get('content-type') || '').toLowerCase();
      if (type && !/(text\/|html|xml|rss|atom|json)/.test(type)) {
        throw new ChannelFeedError('That link is a file, not a channel page.', 415);
      }
      return { text: await readLimited(response), url: current.toString(), contentType: type };
    }
    throw new ChannelFeedError('That link redirected too many times.');
  } catch (error) {
    if (error && error.name === 'AbortError') throw new ChannelFeedError('The channel host took too long to respond.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

const attr = (attrs, name) => {
  const re = new RegExp(name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i');
  const m = re.exec(attrs || '');
  return m ? decodeHtmlEntities(m[1] || m[2] || m[3] || '') : '';
};

function metaContent(html, name) {
  const wanted = String(name || '').toLowerCase();
  const re = /<meta\b([^>]+)>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const key = (attr(m[1], 'property') || attr(m[1], 'name') || '').toLowerCase();
    if (key === wanted) return clean(attr(m[1], 'content'), 500);
  }
  return '';
}

function stableId(value) {
  let hash = 2166136261;
  for (const ch of String(value || '')) {
    hash ^= ch.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return 'feed_' + (hash >>> 0).toString(36);
}

function providerFor(url) {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') return 'youtube';
  if (host === 'vimeo.com' || host === 'player.vimeo.com') return 'vimeo';
  if (host === 'facebook.com' || host === 'm.facebook.com' || host === 'fb.watch') return 'facebook';
  if (host === 'tiktok.com' || host === 'm.tiktok.com' || host === 'vm.tiktok.com') return 'tiktok';
  if (host === 'instagram.com') return 'instagram';
  return 'generic';
}

function youtubeVideoId(url) {
  if (url.hostname.toLowerCase() === 'youtu.be') return url.pathname.split('/').filter(Boolean)[0] || '';
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0] === 'watch') return url.searchParams.get('v') || '';
  if (['shorts', 'embed', 'live'].includes(parts[0])) return parts[1] || '';
  return '';
}

function channelIdFromUrl(url) {
  const match = /\/channel\/(UC[A-Za-z0-9_-]{20,})/.exec(url.pathname);
  return match ? match[1] : '';
}

function youtubeThumb(videoId) {
  return videoId ? 'https://i.ytimg.com/vi/' + encodeURIComponent(videoId) + '/hqdefault.jpg' : '';
}

function parseFeedXml(xml, baseUrl) {
  const items = [];
  const itemRe = /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = itemRe.exec(xml)) !== null) {
    const body = m[2];
    const videoId = (/<yt:videoId>([^<]+)<\/yt:videoId>/.exec(body) || [])[1] || '';
    const linkHref = (/<link\b[^>]*href=["']([^"']+)["'][^>]*>/i.exec(body) || [])[1] || '';
    const linkText = (/<link>([^<]+)<\/link>/i.exec(body) || [])[1] || linkHref;
    const guid = (/<guid[^>]*>([^<]+)<\/guid>/i.exec(body) || [])[1] || '';
    const url = absoluteUrl(videoId ? 'https://www.youtube.com/watch?v=' + videoId : (linkText || guid), baseUrl);
    if (!url) continue;
    const title = clean(decodeHtmlEntities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(body) || [])[1] || ''), 180);
    if (!title) continue;
    const published = clean((/<(?:published|pubDate|updated)>([^<]+)<\/(?:published|pubDate|updated)>/i.exec(body) || [])[1] || '', 80);
    const channelName = clean(decodeHtmlEntities((/<author[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/i.exec(body) || [])[1] || ''), 120);
    const thumbMatch = /<media:thumbnail\b[^>]*url=["']([^"']+)["']/i.exec(body) || /<media:content\b[^>]*url=["']([^"']+)["']/i.exec(body) || /<enclosure\b[^>]*url=["']([^"']+)["']/i.exec(body);
    const thumbnail = absoluteUrl(thumbMatch ? thumbMatch[1] : youtubeThumb(videoId), baseUrl);
    items.push({
      id: stableId(url), title, url, thumbnail, published, channelName,
      provider: /youtube\.com|youtu\.be/i.test(url) ? 'youtube' : providerFor(new URL(url)),
      videoId: videoId || undefined,
      type: videoId ? 'video' : 'link',
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

function pageMeta(html, sourceUrl) {
  return {
    title: metaContent(html, 'og:title') || metaContent(html, 'twitter:title') || clean(decodeHtmlEntities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || ''), 180),
    image: absoluteUrl(metaContent(html, 'og:image') || metaContent(html, 'twitter:image'), sourceUrl),
    description: metaContent(html, 'og:description') || metaContent(html, 'description'),
    canonical: absoluteUrl(metaContent(html, 'og:url'), sourceUrl) || sourceUrl,
  };
}

async function resolveYoutube(url, fetchImpl) {
  const videoId = youtubeVideoId(url);
  if (videoId) {
    let title = 'YouTube video';
    let image = youtubeThumb(videoId);
    try {
      const oembed = await fetchText('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + videoId), fetchImpl);
      const data = JSON.parse(oembed.text);
      title = clean(data.title, 180) || title;
      image = absoluteUrl(data.thumbnail_url, url.toString()) || image;
    } catch {}
    return {
      provider: 'youtube', sourceUrl: url.toString(),
      channel: { id: '', title: 'YouTube', url: url.toString(), image, description: '' },
      items: [{ id: stableId(url.toString()), title, url: 'https://www.youtube.com/watch?v=' + videoId, thumbnail: image, published: '', channelName: '', provider: 'youtube', videoId, type: 'video' }],
      note: '',
    };
  }

  const directChannelId = channelIdFromUrl(url);
  const playlistId = url.searchParams.get('list') || '';
  let channelId = directChannelId;
  let meta = null;
  if (!channelId && !playlistId) {
    const page = await fetchText(url, fetchImpl);
    meta = pageMeta(page.text, page.url);
    const found = /"externalId"\s*:\s*"(UC[A-Za-z0-9_-]+)"/.exec(page.text)
      || /"channelId"\s*:\s*"(UC[A-Za-z0-9_-]+)"/.exec(page.text)
      || /"browseId"\s*:\s*"(UC[A-Za-z0-9_-]+)"/.exec(page.text);
    if (!found) throw new ChannelFeedError('Could not find a YouTube channel at that link.');
    channelId = found[1];
  }

  const feedUrl = playlistId
    ? 'https://www.youtube.com/feeds/videos.xml?playlist_id=' + encodeURIComponent(playlistId)
    : 'https://www.youtube.com/feeds/videos.xml?channel_id=' + encodeURIComponent(channelId);
  const feed = await fetchText(feedUrl, fetchImpl);
  const items = parseFeedXml(feed.text, feed.url);
  const head = feed.text.split(/<(?:item|entry)\b/i)[0];
  const feedTitle = clean(decodeHtmlEntities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head) || [])[1] || ''), 180);
  return {
    provider: 'youtube', sourceUrl: url.toString(),
    channel: {
      id: playlistId || channelId,
      title: (meta && meta.title) || feedTitle || 'YouTube channel',
      url: (meta && meta.canonical) || (playlistId ? 'https://www.youtube.com/playlist?list=' + encodeURIComponent(playlistId) : 'https://www.youtube.com/channel/' + channelId),
      image: meta ? meta.image : '', description: meta ? meta.description : '',
    },
    items,
    note: items.length ? '' : 'This YouTube channel has no public uploads in its feed yet.',
  };
}

function looksLikeFeed(contentType, text) {
  if (/rss|atom|xml/.test(contentType)) return true;
  return /^\s*<\?xml[\s\S]*<(?:rss|feed)\b/i.test(text) || /^\s*<(?:rss|feed)\b/i.test(text);
}

function collectJsonLd(value, out, baseUrl) {
  if (!value || out.length >= MAX_ITEMS) return;
  if (Array.isArray(value)) { value.forEach((item) => collectJsonLd(item, out, baseUrl)); return; }
  if (typeof value !== 'object') return;
  const types = Array.isArray(value['@type']) ? value['@type'] : [value['@type']];
  if (types.some((type) => /VideoObject|Clip|Episode/i.test(String(type || '')))) {
    const url = absoluteUrl(value.url || value.contentUrl || value['@id'] || '', baseUrl);
    const title = clean(value.name || value.headline || value.description || '', 180);
    if (url && title) {
      const imageValue = Array.isArray(value.thumbnailUrl) ? value.thumbnailUrl[0] : value.thumbnailUrl;
      out.push({ title, url, thumbnail: absoluteUrl(imageValue || value.image || '', baseUrl), published: clean(value.uploadDate || value.datePublished || '', 80) });
    }
  }
  if (value.itemListElement) collectJsonLd(value.itemListElement, out, baseUrl);
  for (const key of ['mainEntity', 'hasPart', 'item']) collectJsonLd(value[key], out, baseUrl);
}

function htmlPageItems(html, pageUrl) {
  const source = new URL(pageUrl);
  const fallbackImage = absoluteUrl(metaContent(html, 'og:image') || metaContent(html, 'twitter:image'), pageUrl);
  const found = [];
  const seen = new Set();
  const push = (item) => {
    const url = absoluteUrl(item.url, pageUrl);
    if (!url || found.length >= MAX_ITEMS) return;
    let parsed;
    try { parsed = new URL(url); } catch { return; }
    if (isPrivateHost(parsed.hostname)) return;
    const key = parsed.toString().replace(/[?#].*$/, '');
    if (seen.has(key)) return;
    const title = clean(item.title, 180);
    if (!title) return;
    seen.add(key);
    const videoId = providerFor(parsed) === 'youtube' ? youtubeVideoId(parsed) : '';
    found.push({
      id: stableId(key), title, url: parsed.toString(),
      thumbnail: absoluteUrl(item.thumbnail, pageUrl) || (videoId ? youtubeThumb(videoId) : '') || fallbackImage,
      published: clean(item.published, 80), channelName: '',
      provider: providerFor(parsed), videoId: videoId || undefined,
      type: videoId ? 'video' : 'link',
    });
  };

  const ldRe = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let ld;
  while ((ld = ldRe.exec(html)) !== null && found.length < MAX_ITEMS) {
    try { const items = []; collectJsonLd(JSON.parse(ld[1]), items, pageUrl); items.forEach(push); } catch {}
  }

  const forbidden = /\/(?:about|contact|privacy|terms|login|signin|register|help|support|cookie|account|settings|search)(?:\/|$)/i;
  const mediaPath = /(?:video|watch|reel|clip|short|episode|story|cartoon|kids|children|sermon|media|play|post)/i;
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let a;
  while ((a = anchorRe.exec(html)) !== null && found.length < MAX_ITEMS) {
    const href = attr(a[1], 'href');
    if (!href || href.startsWith('#') || /^(?:javascript|mailto|tel|data):/i.test(href)) continue;
    const raw = absoluteUrl(href, pageUrl);
    if (!raw) continue;
    let parsed;
    try { parsed = new URL(raw); } catch { continue; }
    if (parsed.protocol !== 'https:' || isPrivateHost(parsed.hostname)) continue;
    const sameChannel = parsed.hostname.replace(/^www\./, '') === source.hostname.replace(/^www\./, '');
    const knownPlatform = ['youtube', 'vimeo', 'facebook', 'tiktok', 'instagram'].includes(providerFor(parsed));
    if (!sameChannel && !knownPlatform) continue;
    if (forbidden.test(parsed.pathname)) continue;
    if (sameChannel && parsed.pathname === '/') continue;
    if (!mediaPath.test(parsed.pathname + ' ' + href)) continue;
    const text = clean(attr(a[1], 'aria-label') || attr(a[1], 'title') || decodeHtmlEntities(a[2].replace(/<[^>]*>/g, ' ')), 180);
    if (!text || /^(?:watch|play|open|more|read more|view|see more|next|previous|home|menu)$/i.test(text)) continue;
    push({ title: text, url: parsed.toString(), thumbnail: providerFor(parsed) === 'youtube' ? youtubeThumb(youtubeVideoId(parsed)) : '', published: '' });
  }
  return found;
}

const PROVIDER_LABEL = { youtube: 'YouTube', vimeo: 'Vimeo', facebook: 'Facebook', tiktok: 'TikTok', instagram: 'Instagram', generic: 'Channel' };

function blockedNote(provider) {
  if (provider === 'facebook') return 'Facebook does not expose this page\'s video list to other apps. The page link is still saved, and members can open it directly.';
  if (provider === 'tiktok') return 'TikTok does not expose a public profile feed to other apps. The profile link is still saved, and members can open it in TikTok.';
  if (provider === 'instagram') return 'Instagram does not expose a public profile feed to other apps. The profile link is still saved.';
  return 'That platform did not expose a public list of links. The channel link is still saved.';
}

export async function resolveChannelFeed(raw, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const url = normaliseChannelInput(raw);
  const provider = providerFor(url);
  if (provider === 'youtube') return resolveYoutube(url, fetchImpl);

  let page;
  try {
    page = await fetchText(url, fetchImpl);
  } catch (error) {
    if (error instanceof ChannelFeedError && error.status === 400) throw error;
    return {
      provider, sourceUrl: url.toString(),
      channel: { id: '', title: PROVIDER_LABEL[provider] || 'Channel', url: url.toString(), image: '', description: '' },
      items: [], note: blockedNote(provider),
    };
  }

  if (looksLikeFeed(page.contentType, page.text)) {
    const items = parseFeedXml(page.text, page.url);
    const head = page.text.split(/<(?:item|entry)\b/i)[0];
    const feedTitle = clean(decodeHtmlEntities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head) || [])[1] || ''), 180);
    return {
      provider, sourceUrl: url.toString(),
      channel: { id: '', title: feedTitle || PROVIDER_LABEL[provider], url: page.url, image: '', description: '' },
      items, note: items.length ? '' : blockedNote(provider),
    };
  }

  const meta = pageMeta(page.text, page.url);
  const items = htmlPageItems(page.text, page.url);
  return {
    provider, sourceUrl: url.toString(),
    channel: { id: '', title: meta.title || PROVIDER_LABEL[provider] || 'Channel', url: meta.canonical, image: meta.image, description: meta.description },
    items, note: items.length ? '' : blockedNote(provider),
  };
}

export default { resolveChannelFeed, normaliseChannelInput, isPrivateHost };
