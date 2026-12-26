// Salas online do Horizon Sunset Run.
// Cada sala é um Durable Object: guarda quem está nela, dá a largada e repassa
// a posição dos carros. A física continua no aparelho de cada jogador.
import { DurableObject } from 'cloudflare:workers';

const MAX = 4;                 // jogadores por sala
const POSE = 40;               // bytes de cada pose (ver Online.enviarPose no jogo)
const PREPARO = 25000;         // espera máxima pelo carregamento de todos
const FINAL = 60000;           // tempo para os outros chegarem depois do primeiro
const LIMITE = 25 * 60000;     // duração máxima de uma corrida
const SEM_SINAL = 75000;       // o jogo manda "ping" a cada 20 s
const POR_SEGUNDO = 45;        // mensagens aceitas por conexão
const CARROS = ['gt', 'drift', 'formula', 'boost', 'apex'];
const MAPAS = ['circuit', 'luna'];
const VOLTAS = [1, 3, 5];
const ORIGENS = ['https://pagodo4tw.github.io'];

const NOVA = () => ({ dono: 0, prox: 1, mapa: 'circuit', voltas: 1, fase: 'sala', corrida: 0, grid: [], prontos: [], chegadas: [] });

function nomeLimpo(n) {
  return String(n || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim().replace(/\s+/g, ' ').slice(0, 16) || 'Piloto';
}
function perfil(m) {
  return {
    nome: nomeLimpo(m.nome),
    carro: CARROS.includes(m.carro) ? m.carro : 'gt',
    cor: /^[a-z_]{1,24}$/.test(m.cor) ? m.cor : 'rosso_horizon',
    roda: m.roda === 1 || m.roda === 2 ? m.roda : 0,
  };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/sala\/([A-Z2-9]{5})$/);
    if (!m) return url.pathname.startsWith('/sala/') ? new Response('Sala inválida', { status: 404 }) : env.JOGO.fetch(req);
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Use o jogo para entrar na sala.', { status: 426 });
    // Outros sites não podem gastar o limite grátis pelo navegador dos visitantes.
    const origem = req.headers.get('Origin') || '';
    const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
    if (origem !== url.origin && !ORIGENS.includes(origem) && !(local.test(url.origin) && local.test(origem)))
      return new Response('Origem não autorizada', { status: 403 });
    return env.SALAS.get(env.SALAS.idFromName(m[1])).fetch(req);
  },
};

export class Sala extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ritmo = new WeakMap();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => { this.s = (await ctx.storage.get('sala')) || NOVA(); });
  }

  fetch() {
    const [cliente, servidor] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(servidor);
    servidor.serializeAttachment({ desde: Date.now() });
    if (this.ctx.getWebSockets().length > MAX * 3) this.recusar(servidor, 'cheia');
    return new Response(null, { status: 101, webSocket: cliente });
  }

  // ---- utilidades
  dados(ws) { try { return ws.deserializeAttachment() || {}; } catch { return {}; } }
  lista(fora) {
    return this.ctx.getWebSockets().filter(w => w !== fora && w.readyState === 1)
      .map(ws => ({ ws, ...this.dados(ws) })).filter(p => p.id).sort((a, b) => a.id - b.id);
  }
  manda(ws, m) { try { ws.send(typeof m === 'string' ? m : JSON.stringify(m)); } catch { /* já caiu */ } }
  todos(m, fora) { const t = JSON.stringify(m); for (const p of this.lista(fora)) this.manda(p.ws, t); }
  recusar(ws, motivo) { this.manda(ws, { t: 'erro', motivo }); try { ws.close(4000, motivo); } catch { /* já caiu */ } }
  guarda() { return this.ctx.storage.put('sala', this.s); }
  resumo(fora) {
    const { dono, mapa, voltas, fase, grid } = this.s;
    return { t: 'sala', dono, mapa, voltas, fase, jogadores: this.lista(fora).map(({ id, nome, carro, cor, roda }) =>
      ({ id, nome, carro, cor, roda, correndo: fase !== 'sala' && grid.includes(id) })) };
  }
  avisa(fora) { this.todos(this.resumo(fora), fora); }

  // Celular que perdeu a rede sem se despedir.
  async limpa() {
    const agora = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      const visto = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() || this.dados(ws).desde || agora;
      if (agora - visto > SEM_SINAL) { try { ws.close(4001, 'sem sinal'); } catch { /* já caiu */ } await this.saiu(ws); }
    }
  }

  // ---- mensagens
  async webSocketMessage(ws, msg) {
    const agora = Date.now();
    let r = this.ritmo.get(ws);
    if (!r || agora - r.t > 1000) this.ritmo.set(ws, r = { t: agora, n: 0 });
    if (++r.n > POR_SEGUNDO) { if (r.n > POR_SEGUNDO * 5) this.recusar(ws, 'excesso'); return; }

    if (typeof msg !== 'string') {
      if (this.s.fase !== 'corrida' || msg.byteLength !== POSE) return;
      const { id } = this.dados(ws);
      if (!id || !this.s.grid.includes(id)) return;
      new Uint8Array(msg)[0] = id;
      for (const p of this.lista(ws)) if (this.s.grid.includes(p.id)) { try { p.ws.send(msg); } catch { /* já caiu */ } }
      return;
    }
    if (msg.length > 400) return;
    let m;
    try { m = JSON.parse(msg); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const eu = this.dados(ws), s = this.s;

    if (m.t === 'oi') {
      if (eu.id) return;
      await this.limpa();
      const gente = this.lista();
      if (m.criar && gente.length) return this.recusar(ws, 'ocupada');
      if (!m.criar && !gente.length) return this.recusar(ws, 'inexistente');
      if (gente.length >= MAX) return this.recusar(ws, 'cheia');
      if (m.criar) this.s = NOVA();
      const id = this.s.prox;
      this.s.prox = id % 250 + 1;
      if (m.criar) this.s.dono = id;
      ws.serializeAttachment({ desde: agora, id, ...perfil(m) });
      await this.guarda();
      this.manda(ws, { t: 'bemvindo', id });
      this.avisa();
      return;
    }
    if (!eu.id) return;

    if (m.t === 'perfil') {
      ws.serializeAttachment({ ...eu, ...perfil(m) });
      this.avisa();
    } else if (m.t === 'ajuste' && eu.id === s.dono && s.fase === 'sala') {
      if (MAPAS.includes(m.mapa)) s.mapa = m.mapa;
      if (VOLTAS.includes(m.voltas)) s.voltas = m.voltas;
      await this.guarda();
      this.avisa();
    } else if (m.t === 'largar' && eu.id === s.dono && s.fase === 'sala') {
      await this.limpa();
      const ids = this.lista().map(p => p.id);
      if (ids.length < 2) return this.manda(ws, { t: 'aviso', motivo: 'sozinho' });
      for (let i = ids.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [ids[i], ids[k]] = [ids[k], ids[i]]; }
      Object.assign(s, { fase: 'preparando', corrida: s.corrida + 1, grid: ids, prontos: [], chegadas: [] });
      await this.ctx.storage.setAlarm(agora + PREPARO);
      await this.guarda();
      this.avisa();
      this.todos({ t: 'preparar', corrida: s.corrida, mapa: s.mapa, voltas: s.voltas, grid: ids });
    } else if (m.t === 'pronto' && s.fase === 'preparando' && m.corrida === s.corrida) {
      if (s.grid.includes(eu.id) && !s.prontos.includes(eu.id)) s.prontos.push(eu.id);
      await this.confere();
    } else if (m.t === 'chegada' && s.fase === 'corrida' && m.corrida === s.corrida) {
      if (!s.grid.includes(eu.id) || s.chegadas.some(c => c.id === eu.id)) return;
      const ms = Math.round(m.ms), melhor = Math.round(m.melhor);
      if (!(ms > 20000 && ms < LIMITE) || !(melhor > 0 && melhor <= ms)) return;
      const primeiro = !s.chegadas.some(c => c.ms);
      s.chegadas.push({ id: eu.id, nome: eu.nome, ms, melhor });
      if (primeiro) await this.ctx.storage.setAlarm(agora + FINAL);
      await this.confere();
    } else if (m.t === 'desisti') {
      await this.abandona(eu);
    }
  }

  async abandona(p) {
    const s = this.s;
    if (s.fase === 'sala' || !s.grid.includes(p.id) || s.chegadas.some(c => c.id === p.id)) return;
    s.chegadas.push({ id: p.id, nome: p.nome, ms: 0, melhor: 0 });
    await this.confere();
  }

  resultado() {
    return [...this.s.chegadas].sort((a, b) => (a.ms || 1e12) - (b.ms || 1e12));
  }

  // Avança a sala quando todos carregaram ou todos terminaram.
  async confere(forcar = false) {
    const s = this.s, fora = new Set(s.chegadas.map(c => c.id));
    if (s.fase === 'preparando') {
      const faltam = s.grid.filter(id => !fora.has(id));
      if (!faltam.length) return this.encerra();
      if (forcar || faltam.every(id => s.prontos.includes(id))) {
        s.fase = 'corrida';
        await this.ctx.storage.setAlarm(Date.now() + LIMITE);
        await this.guarda();
        this.todos({ t: 'largada', corrida: s.corrida });
        this.avisa();
        if (fora.size) this.todos({ t: 'chegadas', lista: this.resultado() });
        return;
      }
    } else if (s.fase === 'corrida') {
      if (forcar || s.grid.every(id => fora.has(id))) return this.encerra();
      this.todos({ t: 'chegadas', lista: this.resultado() });
    }
    await this.guarda();
  }

  async encerra() {
    const s = this.s, nomes = new Map(this.lista().map(p => [p.id, p.nome]));
    for (const id of s.grid) if (!s.chegadas.some(c => c.id === id)) s.chegadas.push({ id, nome: nomes.get(id) || 'Piloto', ms: 0, melhor: 0 });
    this.todos({ t: 'fim', lista: this.resultado() });
    Object.assign(s, { fase: 'sala', grid: [], prontos: [], chegadas: [] });
    await this.ctx.storage.deleteAlarm();
    await this.guarda();
    this.avisa();
  }

  async alarm() {
    if (this.s.fase !== 'sala') await this.confere(true);
  }

  // ---- saída
  async saiu(ws) {
    const eu = this.dados(ws);
    if (!eu.id) return;
    try { ws.serializeAttachment({ desde: 0 }); } catch { /* já caiu */ }
    const gente = this.lista(ws);
    if (!gente.length) {
      this.s = NOVA();
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      return;
    }
    if (this.s.dono === eu.id) this.s.dono = gente[0].id;
    await this.abandona(eu);
    await this.guarda();
    this.avisa(ws);
  }
  async webSocketClose(ws, codigo) {
    await this.saiu(ws);
    try { ws.close(codigo === 1005 || codigo === 1006 ? 1000 : codigo); } catch { /* já fechado */ }
  }
  async webSocketError(ws) { await this.saiu(ws); }
}
