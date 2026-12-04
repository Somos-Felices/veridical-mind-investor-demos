import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthorizedAvatarPlayer, BrowserAVSynchronizer, stopPlaybackOnIdentitySwitch } from '../public/avatar-client.mjs';

class FakeMediaElement {
  constructor() { this.events = new Map(); this.currentTime = 0; this.paused = true; this.src = ''; }
  addEventListener(name, callback) { this.events.set(name, callback); }
  dispatch(name) { this.events.get(name)?.(); }
  async play() { this.paused = false; }
  pause() { this.paused = true; }
  removeAttribute(name) { if (name === 'src') this.src = ''; }
  load() {}
  requestVideoFrameCallback(callback) { this.frameCallback = callback; }
}

const answer = (overrides = {}) => ({
  category: 'A', llmInvoked: true, turnId: 'turn-safe-1', answer: 'Authorized synthetic response.',
  media: {
    status: 'ready', audioUrl: '/api/media/audio-opaque', videoUrl: '/api/media/video-opaque',
    audioFirstIntelligibleOffsetMs: 0, audioFirstIntelligibleSequence: 0,
  },
  ...overrides,
});

test('Category C and unavailable media never start browser playback', async () => {
  const audio = new FakeMediaElement(); const video = new FakeMediaElement();
  const player = new AuthorizedAvatarPlayer({ audio, video, origin: 'https://demo.test' });
  assert.equal((await player.play(answer({ category: 'C', llmInvoked: false }))).status, 'suppressed');
  assert.equal((await player.play(answer({ media: { status: 'unavailable' } }))).status, 'unavailable');
  assert.equal(audio.paused, true);
  assert.equal(video.paused, true);
  assert.equal(audio.src, '');
  assert.equal(video.src, '');
});

test('identity switching interrupts active avatar playback', async () => {
  let interruptions = 0;
  const interrupt = async () => { interruptions += 1; };
  await stopPlaybackOnIdentitySwitch('cristian', 'karen_neumann', interrupt);
  await stopPlaybackOnIdentitySwitch('karen_neumann', 'karen_neumann', interrupt);
  assert.equal(interruptions, 1);
});

test('authorized media requires same-origin protected paths', async () => {
  const player = new AuthorizedAvatarPlayer({ audio: new FakeMediaElement(), video: new FakeMediaElement(), origin: 'https://demo.test' });
  await assert.rejects(player.play(answer({ media: { status: 'ready', audioUrl: 'https://provider.test/a.mp3', videoUrl: '/api/media/video' } })), /same-origin/);
});

test('browser acknowledgements measure first intelligible audio, video frames, drops, and interruption', async () => {
  const audio = new FakeMediaElement(); const video = new FakeMediaElement();
  let now = 100;
  const events = []; const errors = [];
  const player = new AuthorizedAvatarPlayer({
    audio, video, origin: 'https://demo.test', clock: () => { now += 20; return now; },
    onPresentation: (event) => events.push(event), onError: (event) => errors.push(event),
  });
  const started = await player.play(answer());
  assert.equal(started.status, 'playing');
  assert.equal(video.muted, true);
  assert.equal(audio.paused, false);
  assert.equal(video.paused, false);
  audio.currentTime = 0.01;
  audio.dispatch('timeupdate');
  video.frameCallback(0, { presentedFrames: 1, mediaTime: 0.01 });
  video.frameCallback(40, { presentedFrames: 3, mediaTime: 0.04 });
  assert.equal(player.report().firstAudioPresentedAtMs, 120);
  assert.equal(player.report().firstVideoPresentedAtMs, 140);
  assert.equal(player.report().syncErrorMs, 20);
  assert.equal(player.report().synchronized, true);
  assert.equal(player.report().droppedFrames, 1);
  assert.deepEqual(events.map((event) => event.stage), [
    'audio_first_intelligible_presented', 'video_frame_presented', 'video_frame_presented',
  ]);
  assert.deepEqual(errors, []);
  await player.interrupt();
  assert.equal(audio.paused, true);
  assert.equal(video.paused, true);
  assert.equal(audio.src, '');
  assert.equal(video.src, '');
});

test('sync failures are surfaced and stale turn callbacks are ignored', async () => {
  const sync = new BrowserAVSynchronizer({ toleranceMs: 5 });
  sync.audioIntelligible(0, 10);
  sync.videoFrame(0, 0, 30);
  assert.equal(sync.report().synchronized, false);

  const audio = new FakeMediaElement(); const video = new FakeMediaElement();
  const events = []; const errors = [];
  const player = new AuthorizedAvatarPlayer({ audio, video, origin: 'https://demo.test', onPresentation: (e) => events.push(e), onError: (e) => errors.push(e) });
  await player.play(answer());
  const staleCallback = video.frameCallback;
  await player.play(answer({ turnId: 'turn-safe-2' }));
  staleCallback(0, { presentedFrames: 1, mediaTime: 0 });
  assert.equal(events.length, 0);
  assert.equal(player.activeTurnId, 'turn-safe-2');
  assert.deepEqual(errors, []);
  await player.cancel();
});
