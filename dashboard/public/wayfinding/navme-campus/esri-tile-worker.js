// Decode the campus imagery independently of the foreground globe animation.
self.onmessage = async ({data: {key, url}}) => {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Tile unavailable');
    const bitmap = await createImageBitmap(await response.blob(), {imageOrientation: 'flipY'});
    self.postMessage({key, bitmap}, [bitmap]);
  } catch {
    self.postMessage({key});
  }
};
