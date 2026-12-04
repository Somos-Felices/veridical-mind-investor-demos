export class BrowserAVSynchronizer {
  constructor({ toleranceMs = 80 } = {}) {
    if (!Number.isFinite(toleranceMs) || toleranceMs < 0) throw new TypeError('Invalid sync tolerance.');
    this.toleranceMs = toleranceMs;
    this.nextAudioSequence = 0;
    this.nextVideoSequence = 0;
    this.lastVideoPts = -1;
    this.firstAudioAt = null;
    this.firstVideoAt = null;
    this.audioUnderruns = 0;
    this.droppedFrames = 0;
    this.staleEvents = 0;
  }

  audioIntelligible(sequence, presentedAtMs) {
    if (!Number.isInteger(sequence) || sequence < 0 || !Number.isFinite(presentedAtMs)) return false;
    if (sequence <= this.lastIntelligibleSequence) { this.staleEvents += 1; return false; }
    this.lastIntelligibleSequence = sequence;
    if (this.firstAudioAt === null) this.firstAudioAt = presentedAtMs;
    return true;
  }

  videoFrame(sequence, presentationTimeMs, presentedAtMs) {
    if (!Number.isInteger(sequence) || sequence < 0 || !Number.isFinite(presentationTimeMs) || !Number.isFinite(presentedAtMs)) return false;
    if (sequence < this.nextVideoSequence || presentationTimeMs < this.lastVideoPts) { this.staleEvents += 1; return false; }
    if (sequence > this.nextVideoSequence) this.droppedFrames += sequence - this.nextVideoSequence;
    this.nextVideoSequence = sequence + 1;
    this.lastVideoPts = presentationTimeMs;
    if (this.firstVideoAt === null) this.firstVideoAt = presentedAtMs;
    return true;
  }

  audioUnderrun() { this.audioUnderruns += 1; }

  report() {
    const syncErrorMs = this.firstAudioAt === null || this.firstVideoAt === null
      ? null : Math.abs(this.firstAudioAt - this.firstVideoAt);
    return {
      firstAudioPresentedAtMs: this.firstAudioAt,
      firstVideoPresentedAtMs: this.firstVideoAt,
      syncErrorMs,
      synchronized: syncErrorMs !== null && syncErrorMs <= this.toleranceMs,
      droppedFrames: this.droppedFrames,
      audioUnderruns: this.audioUnderruns,
      staleEvents: this.staleEvents,
    };
  }
}

export function stopPlaybackOnIdentitySwitch(currentIdentity, nextIdentity, stopPlayback) {
  if (currentIdentity === nextIdentity) return Promise.resolve();
  return Promise.resolve().then(stopPlayback);
}

function sameOriginMediaPath(value, origin) {
  if (typeof value !== 'string') return false;
  let parsed;
  try { parsed = new URL(value, origin); } catch { return false; }
  return parsed.origin === origin && parsed.pathname.startsWith('/api/media/')
    && !parsed.pathname.split('/').some((part) => part === '.' || part === '..');
}

export class AuthorizedAvatarPlayer {
  constructor({ audio, video, origin, clock = () => performance.now(), onPresentation = () => {}, onError = () => {}, onInterrupted = () => {}, onEnded = () => {} }) {
    this.audio = audio;
    this.video = video;
    this.origin = origin;
    this.clock = clock;
    this.onPresentation = onPresentation;
    this.onError = onError;
    this.onInterrupted = onInterrupted;
    this.onEnded = onEnded;
    this.activeTurnId = null;
    this.generation = 0;
    this.abortController = null;
    this.sync = null;
    this._visibilityHandler = null;
  }

  async play(response) {
    if (!response || !['A', 'B'].includes(response.category) || response.llmInvoked !== true || !response.answer) {
      await this.cancel();
      return { status: 'suppressed', reason: 'core_not_authorized' };
    }
    if (!response.media || response.media.status !== 'ready') {
      await this.cancel();
      return { status: 'unavailable', reason: response.media?.reason || 'provider_not_configured' };
    }
    const turnId = response.turnId;
    const { audioUrl, videoUrl } = response.media;
    if (typeof turnId !== 'string' || !turnId
        || !sameOriginMediaPath(audioUrl, this.origin)
        || !sameOriginMediaPath(videoUrl, this.origin)
        || !Number.isFinite(response.media.audioFirstIntelligibleOffsetMs)
        || response.media.audioFirstIntelligibleOffsetMs < 0) {
      throw new TypeError('Media response is not a valid same-origin, correlated response.');
    }

    await this.cancel();
    const generation = ++this.generation;
    this.activeTurnId = turnId;
    this.abortController = new AbortController();
    this.sync = new BrowserAVSynchronizer({ toleranceMs: response.media.syncToleranceMs ?? 80 });
    this.sync.lastIntelligibleSequence = -1;
    this.audio.src = audioUrl;
    this.video.src = videoUrl;
    this.audio.controls = true;
    this.video.controls = false;
    this.video.playsInline = true;
    this.video.muted = true;
    const notifyIfCurrent = (event) => {
      if (generation !== this.generation || turnId !== this.activeTurnId) return;
      this.onPresentation({ ...event, turnId, clockDomain: 'browser_performance' });
    };
    this.audio.addEventListener('waiting', () => this.sync?.audioUnderrun(), { signal: this.abortController.signal });
    this.audio.addEventListener('error', () => this.onError({ turnId, failure: 'audio_playback_failed' }), { signal: this.abortController.signal });
    this.audio.addEventListener('ended', () => this.onEnded({ turnId, report: this.sync?.report() ?? null }), { signal: this.abortController.signal });
    this.video.addEventListener('error', () => this.onError({ turnId, failure: 'video_playback_failed' }), { signal: this.abortController.signal });
    this._visibilityHandler = () => {
      if (globalThis.document?.hidden && this.activeTurnId === turnId) void this.cancel();
    };
    globalThis.document?.addEventListener('visibilitychange', this._visibilityHandler);
    this._offlineHandler = () => {
      if (this.activeTurnId === turnId) {
        this.onError({ turnId, failure: 'network_interrupted' });
        void this.cancel();
      }
    };
    globalThis.addEventListener?.('offline', this._offlineHandler);

    try {
      await Promise.all([this.audio.play(), this.video.play()]);
      if (generation !== this.generation) return { status: 'interrupted', turnId };
      this.audio.addEventListener('timeupdate', () => {
        const firstIntelligible = response.media.audioFirstIntelligibleOffsetMs;
        if (Number.isFinite(firstIntelligible) && this.audio.currentTime * 1000 >= firstIntelligible && this.sync.firstAudioAt === null) {
          const now = this.clock();
          this.sync.audioIntelligible(response.media.audioFirstIntelligibleSequence ?? 0, now);
          notifyIfCurrent({ stage: 'audio_first_intelligible_presented', atMs: now });
          this._checkSynchronization(turnId);
        }
      }, { signal: this.abortController.signal });
      if (typeof this.video.requestVideoFrameCallback === 'function') {
        const onFrame = (_now, meta) => {
          if (generation !== this.generation || turnId !== this.activeTurnId) return;
          const now = this.clock();
          const sequence = Number.isInteger(meta.presentedFrames) ? meta.presentedFrames - 1 : this.sync.nextVideoSequence;
          const pts = Number.isFinite(meta.mediaTime) ? meta.mediaTime * 1000 : now;
          this.sync.videoFrame(sequence, pts, now);
          notifyIfCurrent({ stage: 'video_frame_presented', atMs: now, sequence, presentationTimeMs: pts });
          this._checkSynchronization(turnId);
          this.video.requestVideoFrameCallback(onFrame);
        };
        this.video.requestVideoFrameCallback(onFrame);
      } else {
        this.onError({ turnId, failure: 'video_presentation_ack_unavailable' });
        void this.cancel();
      }
      return { status: 'playing', turnId, sync: this.sync.report() };
    } catch (error) {
      await this.cancel();
      this.onError({ turnId, failure: 'playback_start_failed' });
      throw error;
    }
  }

  report() { return this.sync?.report() ?? null; }

  _checkSynchronization(turnId) {
    const report = this.sync?.report();
    if (report?.syncErrorMs !== null && report && !report.synchronized) {
      this.onError({ turnId, failure: 'audiovisual_sync_out_of_tolerance', stage: 'audiovisual_sync_out_of_tolerance', sync: report });
      void this.cancel();
    }
  }

  async interrupt() {
    const turnId = this.activeTurnId;
    const report = this.sync?.report() ?? null;
    await this.cancel();
    if (turnId) this.onInterrupted({ turnId, report });
  }

  async cancel() {
    this.generation += 1;
    this.activeTurnId = null;
    this.abortController?.abort();
    this.abortController = null;
    if (this._visibilityHandler) globalThis.document?.removeEventListener('visibilitychange', this._visibilityHandler);
    this._visibilityHandler = null;
    if (this._offlineHandler) globalThis.removeEventListener?.('offline', this._offlineHandler);
    this._offlineHandler = null;
    for (const element of [this.audio, this.video]) {
      if (!element) continue;
      try { element.pause(); } catch {}
      try { element.removeAttribute('src'); element.load(); } catch {}
    }
  }
}
