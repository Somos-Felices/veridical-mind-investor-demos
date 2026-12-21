import { AuthorizedAvatarPlayer, stopPlaybackOnIdentitySwitch } from './avatar-client.mjs';

const identities = {
  cristian: {
    name: 'Cristián Núñez', monogram: 'CN', kicker: 'FOUNDER · VERIDICAL MIND', title: "Explore Cristián's perspective",
    bio: "A founder's perspective on the product, its patent, Favorite Music Therapy, and the experiences that shaped its purpose.",
    welcome: 'Cristián is the first development target. The approved corpus and server configuration must be verified before queries are enabled.',
    prompts: ['What is Veridical Mind?', 'How did FMT begin in Iquique?', 'What does the patent describe?'],
  },
  karen_neumann: {
    name: 'Karen Neumann', monogram: 'KN', kicker: 'AVATAR · ONBOARDING',
    title: "Explore Karen's perspective",
    bio: 'Karen is the second avatar in the delivery sequence. Her source package and permissions are not yet verified.',
    welcome: 'Karen is pending onboarding. Her approved source package and permissions must be verified before queries are enabled.',
    prompts: [],
  },
  demian_muller: {
    name: 'Demian Müller', monogram: 'DM', kicker: 'AVATAR · NOT ONBOARDED',
    title: "Explore Demian's perspective",
    bio: 'This identity has not been onboarded.',
    welcome: 'Demian has not been onboarded. This identity is unavailable for queries.',
    prompts: [],
  },
  marcela_thais: {
    name: 'Marcela Thais', monogram: 'MT', kicker: 'AVATAR · NOT ONBOARDED',
    title: "Explore Marcela's perspective",
    bio: 'This identity has not been onboarded.',
    welcome: 'Marcela has not been onboarded. This identity is unavailable for queries.',
    prompts: [],
  },
};
const defaultReadiness = {
  cristian: 'development_target',
  karen_neumann: 'onboarding_pending',
  demian_muller: 'not_onboarded',
  marcela_thais: 'not_onboarded',
};
const readinessLabels = {
  operational: 'Operational · verified configuration',
  development_target: 'Development target · not operational',
  onboarding_pending: 'Onboarding pending',
  not_onboarded: 'Not yet onboarded',
};
const $ = (id) => document.getElementById(id);
const access = $('access'); const experience = $('experience'); const messages = $('messages');
let activeIdentity = 'cristian'; let loading = false; let toastTimer; let activeAvatarPlayer = null;
let identityGeneration = 0; let activeQueryController = null; let sessionExpiryTimer = null;
const identityReadiness = { ...defaultReadiness };
function toast(message) { const el = $('toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3200); }
function escapeHtml(value) { const el = document.createElement('span'); el.textContent = String(value ?? ''); return el.innerHTML; }
function isSpanishQuestion(text) {
  const tokens = String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z]+/g) || [];
  const spanish = new Set(['como','cual','cuales','cuando','cuanto','donde','es','esta','estan','gracias','hola','hoy','la','las','los','pero','por','porque','puede','puedes','que','quien','quienes','son','tiene','tienen','y']);
  const english = new Set(['about','after','are','can','could','did','do','does','for','from','have','has','hello','how','is','please','should','the','this','that','was','were','what','when','where','which','who','why','with','would','you','your']);
  const esScore = new Set(tokens.filter((token) => spanish.has(token))).size;
  const enScore = new Set(tokens.filter((token) => english.has(token))).size;
  return esScore > enScore || /[¿¡ñÑáéíóúÁÉÍÓÚüÜ]/.test(String(text ?? ''));
}
function addMessage(role, text, sources = [], insufficient = false, result = null, responseLanguage = 'en') {
  const responseIdentity = activeIdentity;
  const wrap = document.createElement('div');
  if (role === 'user') { wrap.className = 'message user'; wrap.textContent = text; }
  else {
    wrap.className = 'answer-wrap';
    const label = document.createElement('div'); label.className = 'answer-label'; label.textContent = 'GROUNDED KNOWLEDGE · TEXT RESPONSE'; wrap.append(label);
    if (result?.category && ['A', 'B', 'C'].includes(result.category)) {
      const badge = document.createElement('span');
      badge.className = `category-badge category-${result.category.toLowerCase()}`;
      badge.textContent = responseLanguage === 'es' ? (result.category === 'A' ? 'A · RESPALDADO' : result.category === 'B' ? 'B · RESPALDO PARCIAL' : 'C · ABSTENCIÓN') : (result.category === 'A' ? 'A · SUPPORTED' : result.category === 'B' ? 'B · PARTIALLY SUPPORTED' : 'C · ABSTAINED');
      wrap.append(badge);
    }
    const body = document.createElement('div'); body.className = 'message'; body.textContent = text; wrap.append(body);
    if (result?.category === 'B') {
      const note = document.createElement('div'); note.className = 'partial-note';
      note.textContent = responseLanguage === 'es' ? 'EVIDENCIA PARCIAL · Solo los hechos respaldados deben presentarse como establecidos; la evidencia disponible no establece los datos que faltan.' : 'PARTIAL EVIDENCE · Only supported facts should be stated as established; missing facts must remain explicitly unestablished.';
      wrap.append(note);
    }
    if (insufficient || result?.category === 'C') {
      const note = document.createElement('div'); note.className = 'insufficient-note';
      note.textContent = responseLanguage === 'es' ? 'EVIDENCIA INSUFICIENTE · No se autorizó generar una respuesta. Las fuentes aprobadas disponibles no permiten establecer la información solicitada.' : 'INSUFFICIENT EVIDENCE · No answer generation was authorized. The available approved sources do not establish the requested information.';
      wrap.append(note);
    }
    if (sources.length) {
      const details = document.createElement('details'); details.className = 'evidence';
      const summary = document.createElement('summary'); summary.textContent = responseLanguage === 'es' ? `Ver referencias de las fuentes (${sources.length})` : `View source references (${sources.length})`; details.append(summary);
      const list = document.createElement('div'); list.className = 'source-list';
      for (const source of sources) {
        const row = document.createElement('article'); row.className = 'source-item';
        const title = document.createElement('strong');
        title.textContent = [source.source || 'Source reference', source.title, source.section].filter(Boolean).join(' · ');
        row.append(title);
        const metadata = [source.version ? `${responseLanguage === 'es' ? 'Versión' : 'Version'}: ${source.version}` : '', source.language ? `${responseLanguage === 'es' ? 'Idioma' : 'Language'}: ${source.language}` : ''].filter(Boolean);
        if (metadata.length) {
          const meta = document.createElement('span'); meta.className = 'source-metadata'; meta.textContent = metadata.join(' · '); row.append(meta);
        }
        for (const locator of Array.isArray(source.locators) ? source.locators : []) {
          const locatorText = document.createElement('span'); locatorText.className = 'source-locator';
          locatorText.textContent = [locator.type, locator.value].filter(Boolean).join(': ');
          row.append(locatorText);
        }
        list.append(row);
      }
      details.append(list); wrap.append(details);
    }
    if (result?.category === 'C' || result?.llmInvoked !== true) void stopAvatarPlayback();
    if (result?.media?.status === 'ready' && ['A', 'B'].includes(result.category) && result.llmInvoked === true) {
      const stage = document.createElement('section'); stage.className = 'avatar-playback';
      const label = document.createElement('p'); label.className = 'avatar-playback-label'; label.textContent = 'Core-authorized audiovisual response'; stage.append(label);
      const video = document.createElement('video'); video.className = 'avatar-video'; video.setAttribute('playsinline', ''); video.setAttribute('aria-label', 'Synchronized avatar video'); stage.append(video);
      const audio = document.createElement('audio'); audio.preload = 'none'; audio.setAttribute('aria-label', 'Response audio'); stage.append(audio);
      const controls = document.createElement('div'); controls.className = 'avatar-controls';
      const mute = document.createElement('button'); mute.type = 'button'; mute.textContent = 'Mute audio';
      mute.addEventListener('click', () => { audio.muted = !audio.muted; mute.textContent = audio.muted ? 'Unmute audio' : 'Mute audio'; });
      const interrupt = document.createElement('button'); interrupt.type = 'button'; interrupt.textContent = 'Interrupt response';
      interrupt.addEventListener('click', () => void stopAvatarPlayback());
      controls.append(mute, interrupt); stage.append(controls); wrap.append(stage);
      let audioAcknowledged = false; let videoAcknowledged = false;
      activeAvatarPlayer = new AuthorizedAvatarPlayer({
        audio,
        video,
        origin: window.location.origin,
        onError: (event) => {
          label.textContent = `Audiovisual playback stopped: ${event.failure}.`;
          void acknowledgePlayback(result, { ...event, stage: ['audio_playback_failed', 'video_playback_failed', 'network_interrupted', 'audiovisual_sync_out_of_tolerance'].includes(event.failure) ? event.failure : 'playback_interrupted' }, responseIdentity);
        },
        onPresentation: (event) => {
          stage.dataset.lastPresentation = event.stage;
          if (event.stage === 'audio_first_intelligible_presented' && !audioAcknowledged) {
            audioAcknowledged = true;
            void acknowledgePlayback(result, event, responseIdentity);
          } else if (event.stage === 'video_frame_presented' && !videoAcknowledged) {
            videoAcknowledged = true;
            void acknowledgePlayback(result, event, responseIdentity);
          }
        },
        onInterrupted: (event) => void acknowledgePlayback(result, { ...event, stage: 'playback_interrupted' }, responseIdentity),
        onEnded: (event) => void acknowledgePlayback(result, { ...event, stage: 'playback_completed' }, responseIdentity),
      });
      void activeAvatarPlayer.play(result).catch(() => { label.textContent = 'Audiovisual playback could not start.'; });
    }
  }
  messages.append(wrap); messages.scrollTop = messages.scrollHeight;
}
function showWelcome() { messages.replaceChildren(); const n = document.createElement('div'); n.className = 'welcome-note'; n.textContent = identities[activeIdentity].welcome; messages.append(n); }
async function stopAvatarPlayback() { if (!activeAvatarPlayer) return; const player = activeAvatarPlayer; activeAvatarPlayer = null; await player.interrupt(); }
function renderDemo(id) {
  activeQueryController?.abort();
  activeQueryController = null;
  void stopPlaybackOnIdentitySwitch(activeIdentity, id, stopAvatarPlayback);
  identityGeneration += 1;
  activeIdentity = id; const data = identities[id];
  document.querySelectorAll('.persona-tab').forEach((tab) => {
    const selected = tab.dataset.identity === id;
    tab.classList.toggle('selected', selected);
    tab.setAttribute('aria-pressed', String(selected));
    const tabReadiness = identityReadiness[tab.dataset.identity] || defaultReadiness[tab.dataset.identity];
    tab.querySelector('[data-readiness]').textContent = readinessLabels[tabReadiness] || readinessLabels[defaultReadiness[tab.dataset.identity]];
  });
  $('monogram').textContent = data.monogram; $('persona-kicker').textContent = data.kicker; $('persona-name').textContent = data.name; $('persona-bio').textContent = data.bio; $('conversation-title').textContent = data.title;
  const readiness = identityReadiness[id] || defaultReadiness[id];
  const operational = readiness === 'operational';
  $('identity-readiness').textContent = readinessLabels[readiness] || readinessLabels[defaultReadiness[id]];
  $('question').disabled = !operational;
  $('question').placeholder = operational ? 'Ask a question…' : 'Queries are unavailable until this identity is ready.';
  document.querySelector('.send-button').disabled = loading || !operational;
  const suggestions = $('suggestions'); suggestions.replaceChildren();
  if (operational) data.prompts.forEach((prompt) => { const button = document.createElement('button'); button.type = 'button'; button.className = 'suggestion'; button.textContent = prompt; button.addEventListener('click', () => { $('question').value = prompt; updateCount(); $('question').focus(); }); suggestions.append(button); });
  $('question').value = ''; updateCount(); showWelcome();
}
function updateCount() { const n = $('question').value.length; $('char-count').textContent = `${n.toLocaleString()} / 4,000`; $('question').style.height = 'auto'; $('question').style.height = `${Math.min(110, Math.max(43, $('question').scrollHeight))}px`; }
async function post(url, body, signal) { const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin', signal }); let data; try { data = await response.json(); } catch { throw new Error('The server returned an unexpected response.'); } if (!response.ok) throw Object.assign(new Error(data.error?.message || 'Request failed.'), { code: data.error?.code, status: response.status }); return data; }
function acknowledgePlayback(result, event, identityRef) {
  const mediaUrl = result?.media?.audioUrl;
  if (!mediaUrl || !event?.turnId || !event?.stage) return;
  const report = event.sync || event.report || {};
  const body = {
    mediaUrl, turnId: event.turnId, identityRef, stage: event.stage,
    atMs: Number.isFinite(event.atMs) ? event.atMs : performance.now(),
    ...(Number.isInteger(event.sequence) ? { sequence: event.sequence } : {}),
    ...(Number.isFinite(event.presentationTimeMs) ? { presentationTimeMs: event.presentationTimeMs } : {}),
    ...(Number.isFinite(event.sync?.syncErrorMs) ? { syncErrorMs: event.sync.syncErrorMs } : {}),
    ...(Number.isFinite(report.syncErrorMs) ? { syncErrorMs: report.syncErrorMs } : {}),
    ...(Number.isInteger(report.droppedFrames) ? { droppedFrames: report.droppedFrames } : {}),
    ...(Number.isInteger(report.audioUnderruns) ? { audioUnderruns: report.audioUnderruns } : {}),
  };
  void fetch('/api/media/ack', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin', keepalive: true }).catch(() => {});
  if (['playback_interrupted', 'playback_completed', 'audio_playback_failed', 'video_playback_failed', 'network_interrupted', 'audiovisual_sync_out_of_tolerance'].includes(event.stage)) {
    void fetch(`/api/media/jobs/${encodeURIComponent(event.turnId)}/event`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ turnId: event.turnId, outcome: event.stage }),
      credentials: 'same-origin', keepalive: true,
    }).catch(() => {});
  }
}
function enterSession(identities, expiresAt) {
  clearTimeout(sessionExpiryTimer);
  for (const identity of identities || []) {
    if (Object.hasOwn(identityReadiness, identity.identityRef)
        && Object.hasOwn(readinessLabels, identity.readiness)) {
      identityReadiness[identity.identityRef] = identity.readiness;
    }
  }
  $('access-code').value = '';
  $('fmt-owner-access-code').value = '';
  const expiry = Number.isFinite(expiresAt) ? expiresAt : Date.now();
  sessionExpiryTimer = setTimeout(() => {
    void endSession('Your session expired. Enter the access code again.', null);
  }, Math.max(0, expiry - Date.now()));
  access.hidden = true; experience.hidden = false; $('signout').hidden = false; renderDemo(activeIdentity);
}
$('access-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('access-error').textContent = '';
  const button = event.submitter;
  button.disabled = true;
  button.textContent = 'Checking…';
  try {
    const session = await post('/api/session', { accessCode: $('access-code').value });
    let identities = session.identities;
    let expiresAt = session.expiresAt;
    const ownerAccessCode = $('fmt-owner-access-code').value;
    if (ownerAccessCode) {
      try {
        const ownerSession = await post('/api/fmt-owner/session', { ownerAccessCode });
        identities = ownerSession.identities;
        expiresAt = Math.min(expiresAt, ownerSession.expiresAt);
      } catch (error) {
        await fetch('/api/session/end', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
        throw error;
      }
    }
    enterSession(identities, expiresAt);
  } catch (e) {
    $('access-error').textContent = e.message;
  } finally {
    button.disabled = false;
    button.innerHTML = 'Enter preview <span aria-hidden="true">↗</span>';
  }
});
document.querySelectorAll('.persona-tab').forEach((tab) => tab.addEventListener('click', () => renderDemo(tab.dataset.identity)));
$('question').addEventListener('input', updateCount);
$('question-form').addEventListener('submit', async (event) => {
  event.preventDefault(); if (loading || identityReadiness[activeIdentity] !== 'operational') return; const question = $('question').value.trim(); if (!question) return;
  const requestedIdentity = activeIdentity;
  const requestGeneration = identityGeneration;
  void stopAvatarPlayback();
  loading = true; const button = document.querySelector('.send-button'); button.disabled = true; addMessage('user', question); $('question').value = ''; updateCount();
  const pending = document.createElement('div'); pending.className = 'message answer-wrap'; pending.textContent = 'Finding relevant sources…'; pending.id = 'pending'; messages.append(pending); messages.scrollTop = messages.scrollHeight;
  const queryController = new AbortController();
  activeQueryController = queryController;
  try {
    const result = await post('/api/query', { identityRef: requestedIdentity, question }, queryController.signal);
    pending.remove();
    if (requestGeneration === identityGeneration) addMessage('assistant', result.answer, result.sources, result.status === 'insufficient', result, isSpanishQuestion(question) ? 'es' : 'en');
  }
  catch (e) {
    pending.remove();
    if (e.name !== 'AbortError' && requestGeneration === identityGeneration) addMessage('assistant', e.message);
    if (e.status === 401) await endSession('Your session ended. Enter the access code again.', null);
  }
  finally {
    if (activeQueryController === queryController) activeQueryController = null;
    loading = false; button.disabled = identityReadiness[activeIdentity] !== 'operational'; if (!experience.hidden) $('question').focus();
  }
});
async function endSession(errorMessage = '', toastMessage = 'Session ended.') {
  clearTimeout(sessionExpiryTimer);
  sessionExpiryTimer = null;
  identityGeneration += 1;
  activeQueryController?.abort();
  activeQueryController = null;
  loading = false;
  await stopAvatarPlayback();
  $('question').value = '';
  updateCount();
  showWelcome();
  experience.hidden = true;
  access.hidden = false;
  $('signout').hidden = true;
  $('access-code').value = '';
  $('fmt-owner-access-code').value = '';
  $('access-error').textContent = errorMessage;
  try {
    await fetch('/api/session/end', { method: 'POST', credentials: 'same-origin' });
  } catch {
    // Server expiry still invalidates the signed session; local transcript is cleared regardless.
  }
  if (toastMessage) toast(toastMessage);
}

$('clear-chat').addEventListener('click', async () => {
  identityGeneration += 1;
  activeQueryController?.abort();
  activeQueryController = null;
  loading = false;
  await stopAvatarPlayback();
  showWelcome();
});
$('signout').addEventListener('click', async () => {
  await endSession('', 'Session ended.');
});
document.querySelectorAll('.persona-tab').forEach((tab) => tab.addEventListener('keydown', (event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); const tabs = [...document.querySelectorAll('.persona-tab')]; const index = tabs.indexOf(tab); const nextIndex = (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length; tabs[nextIndex].focus(); tabs[nextIndex].click(); } }));
