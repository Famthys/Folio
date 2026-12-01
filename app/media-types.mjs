const video = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime', mkv: 'video/x-matroska'
};
const audio = {
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg',
  opus: 'audio/ogg', flac: 'audio/flac', weba: 'audio/webm'
};

export const mediaExtensions = [...Object.keys(video), ...Object.keys(audio)];
export function mediaType(extension) {
  return Object.hasOwn(video, extension) ? 'video' : Object.hasOwn(audio, extension) ? 'audio' : null;
}
export function mediaMime(extension) {
  return Object.hasOwn(video, extension) ? video[extension] : Object.hasOwn(audio, extension) ? audio[extension] : null;
}
