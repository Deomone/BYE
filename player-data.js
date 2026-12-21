(() => {
  document.addEventListener('bye:read-player', () => {
    const player = document.querySelector('ytd-reel-video-renderer[is-active] #movie_player') ||
      document.querySelector('#movie_player, ytmusic-player #player, #player .html5-video-player');
    if (!player) return;
    let data, response;
    try { data = player.getVideoData?.(); } catch {}
    try { response = player.getPlayerResponse?.(); } catch {}
    const video = response?.videoDetails;
    const meta = response?.microformat?.playerMicroformatRenderer;
    const id = data?.video_id || video?.videoId;
    if (!id || (video?.videoId && id !== video.videoId)) return;
    document.dispatchEvent(new CustomEvent('bye:player-data', { detail: JSON.stringify({
      id, title: data?.title || video?.title, author: data?.author || video?.author,
      music: meta?.category === 'Music' || video?.shortDescription?.startsWith('Provided to YouTube by'),
      hidden: !!(video?.isPrivate || meta?.isUnlisted || data?.isPrivate)
    }) }));
  });
})();
