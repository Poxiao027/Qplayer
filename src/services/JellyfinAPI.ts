export interface JellyfinServer {
  url: string;
  name: string;
}

export interface JellyfinAuth {
  server: JellyfinServer;
  userId: string;
  token: string;
  username: string;
}

export interface JellyfinItem {
  Id: string;
  Name: string;
  Type: string;
  MediaType?: string;
  CollectionType?: string;
  IsFolder?: boolean;
  ImageTags?: { Primary?: string };
  BackdropImageTags?: string[];
  Overview?: string;
  ProductionYear?: number;
  RunTimeTicks?: number;
  SeriesName?: string;
  SeasonName?: string;
  IndexNumber?: number;
  ParentIndexNumber?: number;
  UserData?: { Played: boolean; PlaybackPositionTicks: number; };
  ChildCount?: number;
}

export interface JellyfinLibrary {
  items: JellyfinItem[];
  StartIndex: number;
  TotalRecordCount: number;
}

const AUTH_HEADER = 'X-Emby-Authorization';

function authHeader(auth: JellyfinAuth): Record<string, string> {
  return {
    [AUTH_HEADER]: `MediaBrowser Client="QPlayer", Device="PC", DeviceId="qplayer-1", Version="1.0", Token="${auth.token}"`,
    'Content-Type': 'application/json',
  };
}

async function fetchJellyfin(url: string, opts: RequestInit = {}): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Jellyfin ${res.status}: ${text.slice(0, 200)}`);
    }
    return res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function authenticateByName(serverUrl: string, username: string, password: string): Promise<JellyfinAuth> {
  const url = `${serverUrl.replace(/\/$/, '')}/Users/AuthenticateByName`;
  const body = JSON.stringify({ Username: username, Pw: password });

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [AUTH_HEADER]: 'MediaBrowser Client="QPlayer", Device="PC", DeviceId="qplayer-1", Version="1.0"',
    },
    body,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Login failed (${res.status}): ${text.slice(0, 200)}`);
  }

  const data = await res.json();
  return {
    server: { url: serverUrl, name: data.ServerName || serverUrl },
    userId: data.User.Id,
    token: data.AccessToken,
    username: data.User.Name || username,
  };
}

export async function getUserViews(auth: JellyfinAuth): Promise<JellyfinItem[]> {
  const url = `${auth.server.url.replace(/\/$/, '')}/Users/${auth.userId}/Views`;
  const data = await fetchJellyfin(url, { headers: authHeader(auth) });
  return data.Items || [];
}

export async function getItems(
  auth: JellyfinAuth,
  parentId: string,
  params: {
    sortBy?: string;
    sortOrder?: string;
    startIndex?: number;
    limit?: number;
    searchTerm?: string;
    includeItemTypes?: string;
    recursive?: boolean;
  } = {},
): Promise<JellyfinLibrary> {
  const base = `${auth.server.url.replace(/\/$/, '')}/Users/${auth.userId}/Items`;
  const qs = new URLSearchParams();
  qs.set('ParentId', parentId);
  qs.set('Fields', 'Overview,MediaSources,Path');
  qs.set('EnableTotalRecordCount', 'true');
  qs.set('EnableImageTypes', 'Primary,Backdrop,Thumb');
  qs.set('ImageTypeLimit', '1');
  qs.set('Limit', String(params.limit || 50));
  if (params.startIndex) qs.set('StartIndex', String(params.startIndex));
  if (params.sortBy) qs.set('SortBy', params.sortBy);
  if (params.sortOrder) qs.set('SortOrder', params.sortOrder);
  if (params.searchTerm) qs.set('SearchTerm', params.searchTerm);
  if (params.includeItemTypes) qs.set('IncludeItemTypes', params.includeItemTypes);
  if (params.recursive) qs.set('Recursive', 'true');

  const data = await fetchJellyfin(`${base}?${qs.toString()}`, { headers: authHeader(auth) });
  return { items: data.Items || [], StartIndex: data.StartIndex || 0, TotalRecordCount: data.TotalRecordCount || 0 };
}

export async function getPlaybackUrl(auth: JellyfinAuth, itemId: string): Promise<string> {
  const base = auth.server.url.replace(/\/$/, '');
  const qs = new URLSearchParams();
  qs.set('MediaSourceId', itemId);
  qs.set('api_key', auth.token);
  qs.set('Static', 'true');

  return `${base}/Videos/${itemId}/stream?${qs.toString()}`;
}

export async function getHlsUrl(auth: JellyfinAuth, itemId: string): Promise<string | null> {
  const base = auth.server.url.replace(/\/$/, '');
  try {
    const info = await fetchJellyfin(`${base}/Items/${itemId}/PlaybackInfo`, {
      method: 'POST',
      headers: authHeader(auth),
      body: JSON.stringify({}),
    });
    const mediaSource = info?.MediaSources?.[0];
    if (mediaSource?.SupportsDirectStream || mediaSource?.SupportsTranscoding) {
      return `${base}/Videos/${itemId}/master.m3u8?api_key=${auth.token}&MediaSourceId=${itemId}&TranscodingMaxAudioChannels=6`;
    }
    return null;
  } catch {
    return null;
  }
}

export function getImageUrl(auth: JellyfinAuth, itemId: string, imageTag: string, width = 400): string {
  const base = auth.server.url.replace(/\/$/, '');
  return `${base}/Items/${itemId}/Images/Primary?maxWidth=${width}&quality=90&tag=${imageTag}`;
}

export function getBackdropUrl(auth: JellyfinAuth, itemId: string, tag: string): string {
  const base = auth.server.url.replace(/\/$/, '');
  return `${base}/Items/${itemId}/Images/Backdrop?maxWidth=1920&quality=90&tag=${tag}`;
}

export async function searchAll(
  auth: JellyfinAuth,
  query: string,
  types = 'Movie,Series,Episode,MusicArtist,MusicAlbum,Audio',
): Promise<JellyfinItem[]> {
  const base = `${auth.server.url.replace(/\/$/, '')}/Users/${auth.userId}/Items`;
  const qs = new URLSearchParams();
  qs.set('SearchTerm', query);
  qs.set('IncludeItemTypes', types);
  qs.set('Recursive', 'true');
  qs.set('Limit', '24');
  qs.set('Fields', 'Overview,MediaSources');

  const data = await fetchJellyfin(`${base}?${qs.toString()}`, { headers: authHeader(auth) });
  return data.Items || [];
}
