import {
  HACK_VIDEO_MAX_BYTES,
  checkVideoFile,
  posterSize,
  posterTime,
  uploadTeamVideo,
  videoContentType,
} from './hackVideoUpload';

const file = (name, type, size = 1000) => ({ name, type, size });

describe('hackVideoUpload', () => {
  it('takes MP4 and MOV by type or extension, up to 250 MB', () => {
    expect(videoContentType(file('demo.mp4', 'video/mp4'))).toBe('video/mp4');
    expect(videoContentType(file('demo.MOV', ''))).toBe('video/quicktime');
    expect(videoContentType(file('demo.m4v', ''))).toBe('video/mp4');
    expect(videoContentType(file('demo.webm', 'video/webm'))).toBe('');
    expect(checkVideoFile(file('demo.mp4', 'video/mp4'))).toBe('');
    expect(checkVideoFile(file('demo.webm', 'video/webm'))).toMatch(/MP4 or MOV/);
    expect(checkVideoFile(file('demo.mp4', 'video/mp4', 0))).toMatch(/empty/);
    expect(checkVideoFile(file('demo.mp4', 'video/mp4', HACK_VIDEO_MAX_BYTES + 1))).toMatch(/250 MB/);
    expect(checkVideoFile(null)).toMatch(/Choose/);
  });

  it('sizes the poster to the video’s shape and picks an early frame', () => {
    expect(posterSize(1080, 1920)).toEqual({ width: 720, height: 1280 });
    expect(posterSize(640, 360)).toEqual({ width: 640, height: 360 });
    expect(posterSize(0, 1920)).toBeNull();
    expect(posterTime(74)).toBe(1);
    expect(posterTime(2)).toBe(0.5);
    expect(posterTime(null)).toBe(0);
  });

  it('uploads the poster, then the file to S3, then attaches it', async () => {
    const poster = new Blob(['jpeg'], { type: 'image/jpeg' });
    const calls = [];
    const request = jest.fn(async (url, options = {}) => {
      calls.push([url, options.method]);
      if (url.endsWith('/image')) return { data: { success: true, data: { url: 'https://cdn.example/poster.jpg' } } };
      if (url.endsWith('/video/upload')) {
        return { data: { success: true, data: { upload: { uploadUrl: 'https://s3.example/put?sig', headers: { 'Content-Type': 'video/mp4' }, key: 'justgo-hack/night-hack/videos/t_1-k.mp4' } } } };
      }
      return { data: { success: true, data: { team: { id: 't_1', video: { url: 'https://s3.example/put' } } } } };
    });
    const put = jest.fn(async (url, body, headers, onProgress) => {
      calls.push([url, 'PUT']);
      onProgress(1);
    });
    const onProgress = jest.fn();
    const video = file('demo.mp4', 'video/mp4', 5000);
    const result = await uploadTeamVideo({
      eventId: 'night-hack', teamId: 't_1', file: video, request, put, onProgress,
      read: async () => ({ width: 1080, height: 1920, durationSec: 74.2, poster }),
    });

    expect(result).toEqual({ team: { id: 't_1', video: { url: 'https://s3.example/put' } }, warning: '' });
    expect(calls).toEqual([
      ['/admin/pivot/hack-events/night-hack/image', 'POST'],
      ['/admin/pivot/hack-events/night-hack/teams/t_1/video/upload', 'POST'],
      ['https://s3.example/put?sig', 'PUT'],
      ['/admin/pivot/hack-events/night-hack/teams/t_1/video', 'POST'],
    ]);
    expect(request.mock.calls[1][1].data).toEqual({ contentType: 'video/mp4', bytes: 5000 });
    expect(put).toHaveBeenCalledWith('https://s3.example/put?sig', video, { 'Content-Type': 'video/mp4' }, onProgress);
    expect(request.mock.calls[2][1].data).toEqual({
      key: 'justgo-hack/night-hack/videos/t_1-k.mp4', posterUrl: 'https://cdn.example/poster.jpg', width: 1080, height: 1920, durationSec: 74.2,
    });
  });

  it('still uploads, with a warning, when the browser can’t read the video', async () => {
    const request = jest.fn(async (url) => (url.endsWith('/video/upload')
      ? { data: { success: true, data: { upload: { uploadUrl: 'https://s3.example/put', headers: {}, key: 'k' } } } }
      : { data: { success: true, data: { team: { id: 't_1' } } } }));
    const result = await uploadTeamVideo({
      eventId: 'night-hack', teamId: 't_1', file: file('demo.mov', ''), request, put: async () => {},
      read: async () => { throw new Error('nope'); },
    });
    expect(result.warning).toMatch(/couldn’t read/);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][1].data).toEqual({ key: 'k', posterUrl: null, width: null, height: null, durationSec: null });
  });

  it('stops before any request for a file it won’t take, and surfaces server refusals', async () => {
    const request = jest.fn();
    await expect(uploadTeamVideo({ eventId: 'e', teamId: 't', file: file('a.webm', 'video/webm'), request })).rejects.toThrow(/MP4 or MOV/);
    expect(request).not.toHaveBeenCalled();
    const refusing = jest.fn(async () => ({ data: { success: false, message: 'Videos must be 250 MB or smaller.' } }));
    await expect(uploadTeamVideo({
      eventId: 'e', teamId: 't', file: file('a.mp4', 'video/mp4'), request: refusing, read: async () => ({ width: null, height: null, durationSec: null, poster: null }),
    })).rejects.toThrow('Videos must be 250 MB or smaller.');
  });
});
