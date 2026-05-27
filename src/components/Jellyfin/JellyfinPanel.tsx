import React, { useState, useCallback, useEffect } from 'react';
import { useStore } from '@/store/useStore';
import {
  JellyfinAuth, JellyfinItem,
  authenticateByName, getUserViews, getItems, getPlaybackUrl, getImageUrl,
  searchAll,
} from '@/services/JellyfinAPI';
import './JellyfinPanel.css';

type Page = 'login' | 'library' | 'content';

export const JellyfinPanel: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [page, setPage] = useState<Page>('login');
  const [auth, setAuth] = useState<JellyfinAuth | null>(null);
  const [serverUrl, setServerUrl] = useState(localStorage.getItem('jf_server') || 'http://localhost:8096');
  const [username, setUsername] = useState(localStorage.getItem('jf_user') || '');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const [views, setViews] = useState<JellyfinItem[]>([]);
  const [currentView, setCurrentView] = useState<JellyfinItem | null>(null);
  const [items, setItems] = useState<JellyfinItem[]>([]);
  const [breadcrumb, setBreadcrumb] = useState<JellyfinItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<JellyfinItem[]>([]);

  const { addToPlaylist, createPlaylist, switchPlaylist, setCurrentMediaIndex, updatePlayerState } = useStore();

  const handleLogin = useCallback(async () => {
    setLoginError('');
    setLoggingIn(true);
    try {
      const result = await authenticateByName(serverUrl.trim(), username.trim(), password);
      setAuth(result);
      localStorage.setItem('jf_server', serverUrl.trim());
      localStorage.setItem('jf_user', username.trim());
      setPage('library');

      const v = await getUserViews(result);
      setViews(v);
    } catch (e: any) {
      setLoginError(e.message || '登录失败');
    } finally {
      setLoggingIn(false);
    }
  }, [serverUrl, username, password]);

  const enterView = useCallback(async (item: JellyfinItem) => {
    if (!auth) return;
    setLoading(true);
    setSearchQuery('');
    setSearchResults([]);
    try {
      if (item.Type === 'CollectionFolder' || item.Type === 'UserView') {
        setCurrentView(item);
        setBreadcrumb([item]);
        const includeTypes = item.CollectionType === 'movies' ? 'Movie' :
          item.CollectionType === 'tvshows' ? 'Series' :
          item.CollectionType === 'music' ? 'Audio,MusicAlbum' : '';
        const data = await getItems(auth, item.Id, { includeItemTypes: includeTypes, sortBy: 'SortName', sortOrder: 'Ascending' });
        setItems(data.items);
      } else {
        await navigateTo(item);
      }
    } catch (e: any) {
      console.error('Jellyfin browse error:', e);
    } finally {
      setLoading(false);
    }
  }, [auth]);

  const navigateTo = useCallback(async (item: JellyfinItem) => {
    if (!auth) return;
    setLoading(true);
    try {
      setBreadcrumb(prev => [...prev, item]);

      if (item.Type === 'Series') {
        setCurrentView(item);
        const seasons = await getItems(auth, item.Id, { includeItemTypes: 'Season', sortBy: 'SortName' });
        setItems(seasons.items);
      } else if (item.Type === 'Season') {
        setCurrentView(item);
        const eps = await getItems(auth, item.Id, { includeItemTypes: 'Episode', sortBy: 'IndexNumber' });
        setItems(eps.items);
      } else if (item.Type === 'MusicAlbum') {
        setCurrentView(item);
        const tracks = await getItems(auth, item.Id, { includeItemTypes: 'Audio', sortBy: 'IndexNumber' });
        setItems(tracks.items);
      } else {
        setCurrentView(item);
        setItems([]);
      }
    } finally {
      setLoading(false);
    }
  }, [auth]);

  const goBack = useCallback(async () => {
    if (breadcrumb.length <= 1) {
      setCurrentView(null);
      setItems([]);
      setBreadcrumb([]);
      return;
    }
    const newBc = [...breadcrumb];
    newBc.pop();
    const prev = newBc[newBc.length - 1];
    setBreadcrumb(newBc);
    setCurrentView(prev || null);

    if (!auth || !prev) { setItems([]); return; }
    setLoading(true);
    try {
      if (prev.Type === 'CollectionFolder' || prev.Type === 'UserView') {
        const includeTypes = prev.CollectionType === 'movies' ? 'Movie' :
          prev.CollectionType === 'tvshows' ? 'Series' :
          prev.CollectionType === 'music' ? 'Audio,MusicAlbum' : '';
        const data = await getItems(auth, prev.Id, { includeItemTypes: includeTypes, sortBy: 'SortName', sortOrder: 'Ascending' });
        setItems(data.items);
      } else if (prev.Type === 'Series') {
        const data = await getItems(auth, prev.Id, { includeItemTypes: 'Season', sortBy: 'SortName' });
        setItems(data.items);
      } else if (prev.Type === 'Season') {
        const data = await getItems(auth, prev.Id, { includeItemTypes: 'Episode', sortBy: 'IndexNumber' });
        setItems(data.items);
      }
    } finally {
      setLoading(false);
    }
  }, [breadcrumb, auth]);

  const handleSearch = useCallback(async () => {
    if (!auth || !searchQuery.trim()) return;
    setLoading(true);
    try {
      const results = await searchAll(auth, searchQuery.trim());
      setSearchResults(results);
    } finally {
      setLoading(false);
    }
  }, [auth, searchQuery]);

  const playItem = useCallback((item: JellyfinItem) => {
    if (!auth) return;
    const url = getPlaybackUrl(auth, item.Id);
    const name = item.Type === 'Episode' && item.SeriesName
      ? `${item.SeriesName} S${(item.ParentIndexNumber || 0).toString().padStart(2, '0')}E${(item.IndexNumber || 0).toString().padStart(2, '0')} - ${item.Name}`
      : item.Name;

    const mediaItem: any = {
      id: `jf_${item.Id}`,
      name,
      path: url,
      type: 'online',
      mediaType: item.MediaType === 'Audio' ? 'audio' : 'video',
      duration: item.RunTimeTicks ? item.RunTimeTicks / 10000000 : 0,
    };

    addToPlaylist([mediaItem]);
    setCurrentMediaIndex(useStore.getState().playlist.find(p => p.id === useStore.getState().currentPlaylistId)?.items.length ?? 0);
    updatePlayerState({ currentMedia: mediaItem, isPlaying: false, currentTime: 0 });
    onClose();
  }, [auth, addToPlaylist, setCurrentMediaIndex, updatePlayerState, onClose]);

  const playAll = useCallback((itemList: JellyfinItem[]) => {
    if (!auth) return;
    const playlistItems: any[] = itemList.map((item, idx) => ({
      id: `jf_${item.Id}_${idx}`,
      name: item.Type === 'Episode' && item.SeriesName
        ? `${item.SeriesName} S${(item.ParentIndexNumber || 0).toString().padStart(2, '0')}E${(item.IndexNumber || 0).toString().padStart(2, '0')}`
        : item.Name,
      path: getPlaybackUrl(auth, item.Id),
      type: 'online',
      mediaType: item.MediaType === 'Audio' ? 'audio' : 'video',
      duration: item.RunTimeTicks ? item.RunTimeTicks / 10000000 : 0,
    }));

    const plName = currentView?.Name || 'Jellyfin';
    createPlaylist(plName);
    addToPlaylist(playlistItems);
    setCurrentMediaIndex(0);
    updatePlayerState({ currentMedia: playlistItems[0], isPlaying: false, currentTime: 0 });
    onClose();
  }, [auth, currentView, addToPlaylist, createPlaylist, setCurrentMediaIndex, updatePlayerState, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (page === 'login') {
    return (
      <div className="jf-panel">
        <div className="jf-header">
          <h3>Jellyfin 媒体库</h3>
          <button className="jf-close" onClick={onClose}>×</button>
        </div>
        <div className="jf-login">
          <div className="jf-login-icon">🎬</div>
          <h4>连接到服务器</h4>
          <input
            type="text" className="jf-input" placeholder="服务器地址 (例: http://192.168.1.100:8096)"
            value={serverUrl} onChange={e => setServerUrl(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleLogin()}
          />
          <input
            type="text" className="jf-input" placeholder="用户名"
            value={username} onChange={e => setUsername(e.target.value)}
          />
          <input
            type="password" className="jf-input" placeholder="密码"
            value={password} onChange={e => setPassword(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleLogin()}
          />
          {loginError && <div className="jf-error">{loginError}</div>}
          <button className="jf-btn primary" onClick={handleLogin} disabled={loggingIn}>
            {loggingIn ? '连接中...' : '登录'}
          </button>
        </div>
      </div>
    );
  }

  const displayItems = searchResults.length > 0 ? searchResults : items;
  const title = searchResults.length > 0 ? `搜索: ${searchQuery}` : (currentView?.Name || '媒体库');

  return (
    <div className="jf-panel">
      <div className="jf-header">
        <div className="jf-title-row">
          {(currentView || searchResults.length > 0) && (
            <button className="jf-back" onClick={goBack}>←</button>
          )}
          <h3>{title}</h3>
        </div>
        <button className="jf-close" onClick={onClose}>×</button>
      </div>

      <div className="jf-search-bar">
        <input
          type="text" className="jf-input" placeholder="搜索..."
          value={searchQuery}
          onChange={e => { setSearchQuery(e.target.value); if (!e.target.value) setSearchResults([]); }}
          onKeyDown={e => e.key === 'Enter' && handleSearch()}
        />
        <button className="jf-btn small" onClick={handleSearch}>搜索</button>
      </div>

      {!currentView && searchResults.length === 0 && (
        <div className="jf-views">
          <div className="jf-section-title">媒体库</div>
          <div className="jf-grid">
            {views.map(v => (
              <div key={v.Id} className="jf-card view-card" onClick={() => enterView(v)}>
                <div className="jf-card-icon">{v.CollectionType === 'tvshows' ? '📺' : v.CollectionType === 'movies' ? '🎬' : v.CollectionType === 'music' ? '🎵' : '📁'}</div>
                <div className="jf-card-name">{v.Name}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {displayItems.length > 0 && (
        <div className="jf-content">
          <div className="jf-section-title">
            {searchResults.length > 0 ? `结果 (${searchResults.length})` : `${displayItems.length} 项`}
            {!searchResults.length && currentView?.Type !== 'CollectionFolder' && currentView?.Type !== 'UserView' && (
              <button className="jf-btn small" onClick={() => playAll(displayItems)}>▶ 全部播放</button>
            )}
          </div>
          <div className="jf-grid">
            {displayItems.map(item => {
              const imageUrl = item.ImageTags?.Primary
                ? getImageUrl(auth!, item.Id, item.ImageTags.Primary)
                : null;
              const isEpisode = item.Type === 'Episode';

              return (
                <div key={item.Id} className="jf-card"
                  onClick={() => item.IsFolder || item.Type === 'Series' || item.Type === 'Season' || item.Type === 'MusicAlbum'
                    ? navigateTo(item) : playItem(item)}>
                  <div className="jf-card-poster">
                    {imageUrl ? <img src={imageUrl} alt="" loading="lazy" /> : (
                      <div className="jf-card-placeholder">{item.Type === 'Movie' || isEpisode ? '🎬' : item.MediaType === 'Audio' ? '🎵' : item.Type === 'Series' ? '📺' : item.Type === 'Season' ? '📁' : item.Type === 'MusicAlbum' ? '💿' : '🎬'}</div>
                    )}
                    {(item.Type === 'Series' || item.Type === 'Season' || item.Type === 'MusicAlbum') && (
                      <div className="jf-card-badge">{item.ChildCount || ''}</div>
                    )}
                    {item.UserData?.Played && <div className="jf-card-played">✓</div>}
                  </div>
                  <div className="jf-card-name" title={item.Name}>
                    {isEpisode && item.IndexNumber != null
                      ? `E${String(item.IndexNumber).padStart(2, '0')} ${item.Name}`
                      : item.Name}
                  </div>
                  {isEpisode && item.SeriesName && (
                    <div className="jf-card-sub">{item.SeriesName}</div>
                  )}
                  {item.ProductionYear && !isEpisode && (
                    <div className="jf-card-sub">{item.ProductionYear}</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {loading && (
        <div className="jf-loading">
          <div className="mpv-spinner" />
        </div>
      )}
    </div>
  );
};

export default JellyfinPanel;
