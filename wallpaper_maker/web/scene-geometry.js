export function mediaSize(layer, media, width, height) {
  const mediaWidth = media?.videoWidth || media?.naturalWidth;
  const mediaHeight = media?.videoHeight || media?.naturalHeight;
  if (!mediaWidth || !mediaHeight) return null;
  if (layer.fit === 'stretch') return [width, height];
  const ratios = [width / mediaWidth, height / mediaHeight];
  const ratio = layer.fit === 'contain' ? Math.min(...ratios) : Math.max(...ratios);
  return [mediaWidth * ratio, mediaHeight * ratio];
}
