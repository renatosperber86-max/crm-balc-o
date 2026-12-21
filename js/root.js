/* CRM Balcão — ROOT PERSONALIZADO
   O administrador edita as telas sem mexer no código:
   - esconder um item (clica nele, aparece o X). Nada se perde: o item fica guardado e volta com "Mostrar".
   - mudar a ordem (antes / depois) e trocar dois itens de lugar.
   - deixar um item flutuante e arrastar para qualquer ponto da tela.
   O "Padrão" é o código original e nunca muda. Cada root (Root 2, Root 3...) guarda só as diferenças,
   na tabela "roots" do Supabase (arquivo supabase/root-personalizado.sql). Cada loja usa o Padrão ou um root. */
import { S, $, $$, esc, norm, q, toast, falhou, isAdmin, menu } from './core.js';
import { telaAtual, irPara, TELAS, empresaAtual } from './app.js';

// o visual do modo editar fica em root.css (carregado daqui para não mexer no index.html)
if (!document.querySelector('link[href="root.css"]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'root.css'; document.head.append(l); }

export const R = { roots: [], semTabela: false, editando: null, sel: null, trocando: null, status: '' };

/* ---------- o que pode ser editado ---------- */
const SEL = [
  '#btnMenu', '.topbar .top-r > *', '#menu .nav-a',
  '#view .bar .btn', '#view .bar .icon-btn', '#view .bar-r > *', '#view .panel-h .btn',
  '#view .panel', '#view .k', '#view .filtros > *',
].join(',');
// nunca editáveis: o próprio botão de editar e partes com dados que mudam (listas, tabelas, mensagens)
const FORA = '#rootEditar, #rootBarra, .root-ferr, .list, table, dialog, .cv-msgs, #pop, #tour';

const escopo = (el) => (el.closest('#view') ? 'tela:' + (telaAtual() || '') : 'geral');
function assinatura(el) {
  if (el.id) return '#' + el.id;
  for (const a of ['tela', 'mi', 'g']) if (el.dataset[a]) return a + '=' + el.dataset[a];
  const tit = el.querySelector(':scope > .panel-h h3, :scope > h3, :scope > .lb');
  const txt = tit ? tit.textContent : (el.getAttribute('aria-label') || el.title || el.textContent);
  return el.tagName.toLowerCase() + ':' + norm(txt).replace(/\s+/g, ' ').trim().slice(0, 40);
}
function nomeDe(el) {
  const tit = el.querySelector(':scope > .panel-h h3, :scope > h3, :scope > .lb');
  const t = (tit ? tit.textContent : (el.getAttribute('aria-label') || el.title || el.textContent || '')).replace(/\s+/g, ' ').trim();
  return (t || 'Item').slice(0, 50);
}
// acha os itens editáveis e dá a cada um uma chave fixa (data-rk)
function editaveis() {
  const todos = $$(SEL).filter((el) => !el.closest(FORA));
  const contagem = {};
  for (const el of todos) {
    const sc = escopo(el); const sig = assinatura(el);
    const k = sc + '|' + sig; const n = contagem[k] = (contagem[k] || 0) + 1;
    if (!el.dataset.rk || el.dataset.rsc !== sc) { el.dataset.rk = sig + (n > 1 ? '~' + n : ''); el.dataset.rsc = sc; }
  }
  return todos;
}

/* ---------- layout ---------- */
const vazio = () => ({ telas: {} });
function layoutAtual() {
  if (R.editando) return R.editando.layout;
  const emp = empresaAtual();
  const r = emp?.root_id && R.roots.find((x) => x.id === emp.root_id);
  return r ? r.layout : null;
}
function cfgDe(lay, sc, criar) {
  if (!lay.telas) lay.telas = {};
  if (!lay.telas[sc] && criar) lay.telas[sc] = { ocultos: [], ordem: [], flut: {}, nomes: {} };
  const c = lay.telas[sc]; if (c) { c.ocultos ||= []; c.ordem ||= []; c.flut ||= {}; c.nomes ||= {}; }
  return c;
}

/* ---------- aplicar nas telas ---------- */
let obs = null; let agendado = false;
function agendar() { if (agendado) return; agendado = true; requestAnimationFrame(() => { agendado = false; aplicar(); }); }
export function aplicar() {
  if (!S.me) return;
  obs?.disconnect();
  try {
    const lay = layoutAtual() || vazio(); const ed = !!R.editando;
    const els = editaveis();
    for (const el of els) {
      const c = cfgDe(lay, el.dataset.rsc) || {};
      const k = el.dataset.rk;
      const oc = (c.ocultos || []).includes(k);
      el.classList.toggle('root-oculto', oc && !ed);
      el.classList.toggle('root-oculto-ed', oc && ed);
      el.classList.toggle('root-item', ed);
      el.classList.toggle('root-sel', ed && R.sel === el);
      el.classList.toggle('root-trocar', ed && R.trocando === el);
      const f = c.flut?.[k];
      if (f) { el.classList.add('root-flut'); el.style.left = f.x + '%'; el.style.top = f.y + '%'; }
      else if (el.classList.contains('root-flut')) { el.classList.remove('root-flut'); el.style.left = ''; el.style.top = ''; }
    }
    // grupo do menu some quando todos os itens dele estão escondidos
    for (const g of $$('#menu .grp')) {
      const itens = $$('.nav-a', g);
      g.classList.toggle('root-oculto', !ed && itens.length > 0 && itens.every((a) => a.classList.contains('root-oculto')));
    }
    // ordem
    const porPai = new Map();
    for (const el of els) { const p = el.parentElement; if (!porPai.has(p)) porPai.set(p, []); porPai.get(p).push(el); }
    for (const [, filhos] of porPai) {
      if (filhos.length < 2) continue;
      const c = cfgDe(lay, filhos[0].dataset.rsc); const ordem = c?.ordem || [];
      const listados = filhos.filter((f) => ordem.includes(f.dataset.rk));
      if (listados.length < 2) continue;
      listados.sort((a, b) => ordem.indexOf(a.dataset.rk) - ordem.indexOf(b.dataset.rk));
      let i = 0; const desejado = filhos.map((f) => (ordem.includes(f.dataset.rk) ? listados[i++] : f));
      if (desejado.every((f, j) => f === filhos[j])) continue;
      const marcas = filhos.map((f) => { const m = document.createComment('r'); f.before(m); return m; });
      marcas.forEach((m, j) => m.replaceWith(desejado[j]));
    }
    if (R.sel && !R.sel.isConnected) fecharFerramentas();
    if (R.sel) posicionarFerramentas();
  } catch (e) { console.error(e); }
  ligarObservador();
}
function ligarObservador() {
  if (!obs) obs = new MutationObserver(agendar);
  const app = $('#app'); if (app) obs.observe(app, { childList: true, subtree: true });
}

/* ---------- carregar ---------- */
export async function rootCarregar() {
  if (!S.me) return;
  try {
    R.roots = await q(S.sb.from('roots').select('*').order('criado_em'));
    R.semTabela = false;
  } catch (e) {
    R.roots = []; R.semTabela = /roots|does not exist|schema cache|42P01|PGRST205/i.test(String(e?.message || e?.code || ''));
  }
  if (R.editando) { const r = R.roots.find((x) => x.id === R.editando.id); if (r) R.editando = r; else sairEdicao(true); }
  botaoEditar();
  aplicar();
}

/* ---------- botão de editar (lápis) na barra de cima, só para o administrador ---------- */
function botaoEditar() {
  let b = $('#rootEditar');
  if (!isAdmin()) { b?.remove(); return; }
  if (!b) {
    b = document.createElement('button');
    b.className = 'icon-btn'; b.id = 'rootEditar'; b.type = 'button';
    b.title = 'Editar as telas (root personalizado)'; b.setAttribute('aria-label', 'Editar as telas');
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg>';
    $('#btnEu')?.before(b);
    b.addEventListener('click', () => escolherRoot(b));
  }
  b.classList.toggle('on', !!R.editando);
}
export function escolherRoot(anchor) {
  if (R.editando) { sairEdicao(); return; }
  if (R.semTabela) { irPara('#/roots'); return; }
  const itens = [
    ...R.roots.map((r) => ['ed:' + r.id, 'Editar ' + r.nome, 'editar']),
    ['novo', 'Criar novo root (cópia do Padrão)', 'mais2'],
    '-',
    ['ger', 'Gerenciar roots e lojas', 'config'],
  ];
  menu(anchor, itens, async (v) => {
    if (v === 'ger') irPara('#/roots');
    else if (v === 'novo') { const r = await criarRoot(); if (r) editar(r.id); }
    else if (v.startsWith('ed:')) editar(v.slice(3));
  });
}

/* ---------- criar / copiar / apagar ---------- */
function proximoNome() {
  let n = 2; const nomes = new Set(R.roots.map((r) => r.nome));
  while (nomes.has('Root ' + n)) n++;
  return 'Root ' + n;
}
export async function criarRoot(nome, base) {
  try {
    const layout = base ? JSON.parse(JSON.stringify(base.layout || {})) : vazio();
    const [r] = await q(S.sb.from('roots').insert({ nome: (nome || proximoNome()).trim(), layout }).select());
    R.roots.push(r); toast(`${r.nome} criado${base ? ' (cópia de ' + base.nome + ')' : ', igual ao Padrão'}`);
    return r;
  } catch (e) { falhou(e); return null; }
}

/* ---------- modo editar ---------- */
export function editar(id) {
  const r = R.roots.find((x) => x.id === id); if (!r) return;
  r.layout = r.layout && typeof r.layout === 'object' ? r.layout : vazio();
  R.editando = r; R.sel = null; R.trocando = null; R.status = 'Tudo salvo';
  document.body.classList.add('root-editando');
  if (telaAtual() === 'roots') irPara('#/painel');
  desenharBarra(); botaoEditar(); aplicar();
  toast('Modo editar ligado: clique em qualquer botão ou quadro');
}
export function sairEdicao(silencioso) {
  if (!R.editando) return;
  salvarAgora();
  R.editando = null; R.sel = null; R.trocando = null;
  document.body.classList.remove('root-editando');
  $('#rootBarra')?.remove(); fecharFerramentas(); botaoEditar(); aplicar();
  if (!silencioso) toast('Edição concluída');
}

let tSalvar = null;
function mudou() {
  R.status = 'Salvando…'; desenharStatus();
  clearTimeout(tSalvar); tSalvar = setTimeout(salvarAgora, 700);
  aplicar();
}
async function salvarAgora() {
  if (!tSalvar) return; clearTimeout(tSalvar); tSalvar = null;
  const r = R.editando; if (!r) return;
  try { await q(S.sb.from('roots').update({ layout: r.layout }).eq('id', r.id)); R.status = 'Tudo salvo'; }
  catch (e) { R.status = 'Não salvou'; falhou(e); }
  desenharStatus();
}

/* ---------- barra de baixo do modo editar ---------- */
function desenharBarra() {
  let b = $('#rootBarra');
  if (!b) { b = document.createElement('div'); b.id = 'rootBarra'; b.className = 'root-barra'; document.body.append(b); }
  const r = R.editando;
  const telas = TELAS.filter((t) => t.id !== 'roots' && (!t.quem || t.quem()));
  b.innerHTML = `<div class="rb-t"><b>Editando: ${esc(r.nome)}</b><span class="small" id="rbStatus">${esc(R.status)}</span></div>
    <div class="rb-a">
      <label class="small">Ir para a tela <select id="rbTela">${telas.map((t) => `<option value="${t.id}" ${t.id === telaAtual() ? 'selected' : ''}>${esc(t.nome)}</option>`).join('')}</select></label>
      <button type="button" class="btn sm" id="rbOcultos">Itens escondidos</button>
      <button type="button" class="btn sm" id="rbLimpar">Voltar esta tela ao Padrão</button>
      <button type="button" class="btn sm pri" id="rbFim">Concluir</button>
    </div>`;
  $('#rbTela', b).onchange = (e) => { fecharFerramentas(); irPara('#/' + e.target.value); };
  $('#rbFim', b).onclick = () => sairEdicao();
  $('#rbOcultos', b).onclick = (e) => listaOcultos(e.currentTarget);
  $('#rbLimpar', b).onclick = () => {
    const lay = R.editando.layout; const sc = 'tela:' + telaAtual();
    if (lay.telas) delete lay.telas[sc];
    fecharFerramentas(); toast('Esta tela voltou a ficar igual ao Padrão (o menu e a barra de cima continuam como estão)');
    mudou(); irPara('#/' + telaAtual(), true);
  };
}
function desenharStatus() { const s = $('#rbStatus'); if (s) s.textContent = R.status; }
export function atualizarBarra() { if (R.editando) { const s = $('#rbTela'); if (s) s.value = telaAtual(); } }

function listaOcultos(anchor) {
  const lay = R.editando.layout; const linhas = [];
  for (const [sc, c] of Object.entries(lay.telas || {})) {
    for (const k of c.ocultos || []) {
      const onde = sc === 'geral' ? 'Menu e barra de cima' : (TELAS.find((t) => 'tela:' + t.id === sc)?.nome || sc.slice(5));
      linhas.push([sc + '\u0001' + k, `${c.nomes?.[k] || k} · ${onde}`, 'olho']);
    }
  }
  if (!linhas.length) { toast('Nenhum item escondido neste root'); return; }
  menu(anchor, [...linhas.map((l) => [l[0], 'Mostrar: ' + l[1]])], (v) => {
    const [sc, k] = v.split('\u0001'); const c = cfgDe(lay, sc);
    c.ocultos = c.ocultos.filter((x) => x !== k); toast('Item de volta no lugar'); mudou();
  });
}

/* ---------- ferramentas do item escolhido ---------- */
function abrirFerramentas(el) {
  R.sel = el; R.trocando = null;
  let f = $('.root-ferr');
  if (!f) { f = document.createElement('div'); f.className = 'root-ferr'; document.body.append(f); f.addEventListener('click', clicarFerramenta); }
  const c = cfgDe(R.editando.layout, el.dataset.rsc, true); const k = el.dataset.rk;
  const oc = c.ocultos.includes(k); const fl = !!c.flut[k];
  f.innerHTML = `<span class="rf-nome">${esc(nomeDe(el))}</span>
    <button type="button" data-rf="ocultar" class="${oc ? '' : 'rf-x'}" title="${oc ? 'Mostrar de novo' : 'Esconder (fica guardado)'}">${oc ? '👁 Mostrar' : '✕'}</button>
    <button type="button" data-rf="antes" title="Mover para antes">◀</button>
    <button type="button" data-rf="depois" title="Mover para depois">▶</button>
    <button type="button" data-rf="trocar" title="Trocar de lugar com outro item">⇄ Trocar</button>
    <button type="button" data-rf="flut" title="${fl ? 'Voltar para o lugar normal' : 'Deixar flutuando e arrastar para onde quiser'}">${fl ? '📌 Soltar no lugar' : '📌 Flutuante'}</button>
    <button type="button" data-rf="fechar" title="Fechar">OK</button>`;
  aplicar();
}
function fecharFerramentas() { R.sel = null; R.trocando = null; $('.root-ferr')?.remove(); }
function posicionarFerramentas() {
  const f = $('.root-ferr'); if (!f || !R.sel) return;
  const r = R.sel.getBoundingClientRect(); const fw = f.offsetWidth, fh = f.offsetHeight;
  let top = r.top - fh - 6; if (top < 8) top = r.bottom + 6;
  f.style.left = Math.max(8, Math.min(r.left, innerWidth - fw - 8)) + 'px';
  f.style.top = Math.min(top, innerHeight - fh - 70) + 'px';
}
function irmaos(el) { return [...el.parentElement.children].filter((x) => x.dataset.rk && x.dataset.rsc === el.dataset.rsc && !x.closest(FORA)); }
function gravarOrdem(lista) {
  const c = cfgDe(R.editando.layout, lista[0].dataset.rsc, true);
  const ks = lista.map((x) => x.dataset.rk);
  c.ordem = c.ordem.filter((k) => !ks.includes(k)).concat(ks);
}
function clicarFerramenta(e) {
  const b = e.target.closest('[data-rf]'); if (!b || !R.sel) return;
  const el = R.sel; const c = cfgDe(R.editando.layout, el.dataset.rsc, true); const k = el.dataset.rk;
  const acao = b.dataset.rf;
  if (acao === 'fechar') { fecharFerramentas(); aplicar(); return; }
  if (acao === 'ocultar') {
    if (c.ocultos.includes(k)) { c.ocultos = c.ocultos.filter((x) => x !== k); toast('Item de volta'); }
    else { c.ocultos.push(k); c.nomes[k] = nomeDe(el); toast('Item escondido. Ele fica guardado: clique nele de novo ou em "Itens escondidos" para voltar.'); }
  } else if (acao === 'antes' || acao === 'depois') {
    const l = irmaos(el); const i = l.indexOf(el); const j = acao === 'antes' ? i - 1 : i + 1;
    if (j < 0 || j >= l.length) { toast('Não dá para ir mais longe neste grupo. Para levar a outro lugar, use Flutuante.', true); return; }
    [l[i], l[j]] = [l[j], l[i]]; gravarOrdem(l);
  } else if (acao === 'trocar') {
    R.trocando = el; toast('Agora clique no item que vai trocar de lugar com este'); aplicar(); return;
  } else if (acao === 'flut') {
    if (c.flut[k]) delete c.flut[k];
    else { const r = el.getBoundingClientRect(); c.flut[k] = { x: +(r.left / innerWidth * 100).toFixed(2), y: +(r.top / innerHeight * 100).toFixed(2) }; c.nomes[k] = nomeDe(el); toast('Agora arraste o item para onde quiser'); }
  }
  mudou(); abrirFerramentas(el);
}
function trocarCom(outro) {
  const a = R.trocando; R.trocando = null;
  if (a === outro) { abrirFerramentas(a); return; }
  if (a.parentElement !== outro.parentElement || a.dataset.rsc !== outro.dataset.rsc) {
    toast('Só dá para trocar com um item do mesmo grupo. Para levar a outro lugar, use Flutuante.', true); abrirFerramentas(a); return;
  }
  const l = irmaos(a); const i = l.indexOf(a), j = l.indexOf(outro);
  [l[i], l[j]] = [l[j], l[i]]; gravarOrdem(l); toast('Itens trocados'); mudou(); abrirFerramentas(a);
}

/* ---------- cliques e arrastar no modo editar ---------- */
let arraste = null; let engolirClique = false;
document.addEventListener('click', (e) => {
  if (!R.editando) return;
  if (engolirClique) { engolirClique = false; e.preventDefault(); e.stopPropagation(); return; }
  if (e.target.closest('#rootBarra, .root-ferr, #pop, dialog, #rootEditar')) return;
  const el = e.target.closest('[data-rk]'); if (!el || el.closest(FORA)) return;
  e.preventDefault(); e.stopPropagation();
  if (R.trocando) trocarCom(el); else abrirFerramentas(el);
}, true);
document.addEventListener('pointerdown', (e) => {
  if (!R.editando || e.button !== 0) return;
  const el = e.target.closest('.root-flut[data-rk]'); if (!el) return;
  const r = el.getBoundingClientRect();
  arraste = { el, dx: e.clientX - r.left, dy: e.clientY - r.top, x0: e.clientX, y0: e.clientY, moveu: false };
}, true);
document.addEventListener('pointermove', (e) => {
  if (!arraste) return;
  if (!arraste.moveu && Math.hypot(e.clientX - arraste.x0, e.clientY - arraste.y0) < 4) return;
  arraste.moveu = true; e.preventDefault();
  const { el } = arraste; const w = el.offsetWidth, h = el.offsetHeight;
  const x = Math.max(0, Math.min(e.clientX - arraste.dx, innerWidth - w)); const y = Math.max(0, Math.min(e.clientY - arraste.dy, innerHeight - h));
  el.style.left = (x / innerWidth * 100) + '%'; el.style.top = (y / innerHeight * 100) + '%';
  if (R.sel === el) posicionarFerramentas();
}, { passive: false });
document.addEventListener('pointerup', () => {
  if (!arraste) return;
  const { el, moveu } = arraste; arraste = null;
  if (!moveu) return;
  engolirClique = true; setTimeout(() => { engolirClique = false; }, 300);
  const c = cfgDe(R.editando.layout, el.dataset.rsc, true);
  c.flut[el.dataset.rk] = { x: +parseFloat(el.style.left).toFixed(2), y: +parseFloat(el.style.top).toFixed(2) };
  mudou();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && R.editando && R.sel) { fecharFerramentas(); aplicar(); } });
addEventListener('resize', () => { if (R.sel) posicionarFerramentas(); });
addEventListener('scroll', () => { if (R.sel) posicionarFerramentas(); }, true);
