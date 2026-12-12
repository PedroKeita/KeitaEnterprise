// Microfone (grava WAV 16 kHz para transcrever) e voz dos funcionários (vozes do Windows/navegador).

// ---------- microfone ----------
export class Recorder {
  // campos (declarados para o TypeScript; os valores são criados no construtor e nos métodos)
  declare chunks: any[];
  declare ctx: any;
  declare proc: any;
  declare stream: any;

  /** onSilence: chamado quando a pessoa fala e depois fica ~1,3 s em silêncio. */
  async start({ onSilence, onLevel }: { onSilence?: () => void; onLevel?: (tier: number) => void } = {}) {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const ctx = (this.ctx = new AudioContext());
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.proc = this.ctx.createScriptProcessor(4096, 1, 1);
    this.chunks = [];
    let spoke = false, quiet = 0, noise = 0.01;
    const startAt = performance.now();
    this.proc.onaudioprocess = (e) => {
      const d = e.inputBuffer.getChannelData(0);
      this.chunks.push(new Float32Array(d));
      let s = 0;
      for (let i = 0; i < d.length; i++) s += d[i] * d[i];
      const levelNum = Math.sqrt(s / d.length);
      onLevel?.(levelNum);
      const dt = d.length / ctx.sampleRate;
      if (performance.now() - startAt < 400) { noise = Math.max(noise, levelNum * 1.6); return; } // mede o ruído do ambiente
      if (levelNum > Math.max(0.02, noise * 2)) { spoke = true; quiet = 0; }
      else if (spoke && (quiet += dt) > 1.3) { spoke = false; onSilence?.(); }
    };
    src.connect(this.proc);
    this.proc.connect(this.ctx.destination);
  }
  async stop() {
    if (!this.ctx) return null;
    this.proc.onaudioprocess = null;
    this.proc.disconnect();
    this.stream.getTracks().forEach((t) => t.stop());
    const rate = this.ctx.sampleRate;
    await this.ctx.close();
    this.ctx = null;
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    if (total < rate * 0.3) return null; // menos de 0,3 s
    const all = new Float32Array(total);
    let o = 0;
    for (const c of this.chunks) { all.set(c, o); o += c.length; }
    return wav(downsample(all, rate, 16000), 16000);
  }
}

function downsample(buf, from, to) {
  if (from === to) return buf;
  const ratio = from / to, out = new Float32Array(Math.floor(buf.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * ratio), b = Math.min(buf.length, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = a; j < b; j++) s += buf[j];
    out[i] = s / Math.max(1, b - a);
  }
  return out;
}

function wav(samples, rate) {
  const buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return new Blob([buf], { type: 'audio/wav' });
}

// ---------- voz ----------
const FEMININE_NAMES = /^(alice|beatriz|isabel|raquel|ester|rute|ingrid|carmen|lis|liz|elis|ruth|miriam|yasmin|jasmin|agnes|ines|inês|rachel|nicole|gabrielle|michelle|danielle|esther|evelyn|karen|kim|sharon|vivian|lilian|eloise|heloise|heloíse|catherine|isis|ísis|madalena|abigail)$/i;
const VOICE_F = /maria|francisca|thalita|leila|yara|raquel|brenda|elza|giovanna|leticia|manuela|fernanda|helena|female|feminina/i;
const VOICE_M = /daniel|antonio|antônio|donato|fabio|humberto|julio|nicolau|valerio|male|masculina/i;

export function genderOf(displayName) {
  const n = String(displayName).trim().split(/\s+/)[0];
  return /a$/i.test(n) || FEMININE_NAMES.test(n) ? 'f' : 'm';
}
const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Tira o que não deve ser lido em voz alta (código, markdown, emojis, links). */
export function speakableText(t, max = 900) {
  let s = String(t)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'o link')
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/[*_~>|#]+/g, ' ')
    .replace(/\p{Extended_Pictographic}|️|‍/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length > max) s = s.slice(0, s.lastIndexOf('.', max) > max * 0.5 ? s.lastIndexOf('.', max) + 1 : max) + ' … o resto está escrito na conversa.';
  return s;
}

export const voiceState = {
  /** fala em andamento (para cancelar quando outra começa) */
  atual: null as symbol | null,
  get ligada() {
    try { return localStorage.getItem('voz') !== 'off'; } catch { return true; }
  },
  set ligada(v) {
    try { localStorage.setItem('voz', v ? 'on' : 'off'); } catch {}
    if (!v) this.parar();
  },
  disponivel: 'speechSynthesis' in window,
  vozes() {
    const allItems = speechSynthesis.getVoices();
    const pt = allItems.filter((v) => /^pt[-_]?BR/i.test(v.lang));
    const entries = pt.length ? pt : allItems.filter((v) => /^pt/i.test(v.lang));
    // vozes "Natural"/"Online" soam bem melhor: ficam na frente
    return entries.sort((a, b) => (/natural|online|neural/i.test(b.name) ? 1 : 0) - (/natural|online|neural/i.test(a.name) ? 1 : 0));
  },
  escolher(member) {
    const listArr = this.vozes();
    const g = genderOf(member.name), h = hash(member.id);
    const same = listArr.filter((v) => (g === 'f' ? VOICE_F : VOICE_M).test(v.name));
    const voice = same.length ? same[h % same.length] : listArr[0] ?? null;
    // sem voz do gênero certo, muda o tom para diferenciar
    const base = same.length ? 1 : g === 'f' ? 1.25 : 0.75;
    return { voice, pitch: base + ((h % 7) - 3) * 0.03, rate: 1.05 + ((h >> 3) % 5) * 0.02 };
  },
  /** Fala o texto com a voz do funcionário. Devolve uma Promise que termina quando ele para de falar. */
  falar(agentEntry, textValue, { onStart, onEnd, onWord }: { onStart?: () => void; onEnd?: () => void; onWord?: () => void } = {}): Promise<void> {
    if (!this.disponivel || !this.ligada) return Promise.resolve();
    this.parar();
    const cleaned = speakableText(textValue);
    if (!cleaned) return Promise.resolve();
    const { voice, pitch, rate } = this.escolher(agentEntry);
    // frases curtas: o Chrome corta falas muito longas
    const parts = cleaned.match(/[^.!?…]+[.!?…]*\s*/g)?.reduce((acc, f) => {
      if (acc.length && (acc.at(-1) + f).length < 220) acc[acc.length - 1] += f; else acc.push(f);
      return acc;
    }, []) ?? [cleaned];
    const id = (this.atual = Symbol());
    return new Promise<void>((resolve) => {
      let i = 0;
      const endAt = () => { if (this.atual === id) this.atual = null; onEnd?.(); resolve(); };
      const upcoming = () => {
        if (this.atual !== id) return endAt();
        if (i >= parts.length) return endAt();
        const u = new SpeechSynthesisUtterance(parts[i++].trim());
        if (voice) u.voice = voice;
        u.lang = voice?.lang ?? 'pt-BR';
        u.pitch = pitch;
        u.rate = rate;
        u.onboundary = () => onWord?.();
        u.onend = upcoming;
        u.onerror = upcoming;
        speechSynthesis.speak(u);
      };
      onStart?.();
      upcoming();
    });
  },
  parar() {
    this.atual = null;
    if (this.disponivel) speechSynthesis.cancel();
  },
};
if (voiceState.disponivel) speechSynthesis.getVoices(); // carrega a lista de vozes cedo
