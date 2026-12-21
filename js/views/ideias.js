// Melhorar CRM: a equipe manda ideias (texto, foto, PDF ou áudio) e o
// administrador recebe tudo na caixa de ideias, com loja, nome e cargo.
import { S, $, $$, esc, q, toast, falhou, icon, fmtDataHora, fmtBytes, isAdmin, uid, nomeSeguro, confirmar, avatar, PAPEL_NOME } from '../core.js';
import { contador } from '../app.js';

const BALDE = 'ideias';
const MAX_MB = 25, MAX_ANEXOS = 10;
let el, anexos = [], rec = null, lista = [], filtro = 'novas', loja = '', destaque = '';

export default {
  async render(root, arg) {
    el = root; anexos = []; destaque = arg || '';
    if (isAdmin()) await caixa(); else await formulario();
  },
  mudarArg(arg) { destaque = arg || ''; if (isAdmin()) { filtro = 'todas'; desenharCaixa(); } },
  sair() { pararGravacao(true); },
};

/* ---------- conta as novas (número no menu e no botão lá em cima) ---------- */
export async function contarIdeias() {
  if (!isAdmin()) return;
  const { count } = await S.sb.from('ideias').select('id', { count: 'exact', head: true }).eq('status', 'nova');
  contador('ideias', count || 0);
  const b = $('#ideiaN'); if (b) { b.hidden = !count; b.textContent = count > 99 ? '99+' : count; }
}

/* ---------- links dos anexos (pasta privada) ---------- */
async function linksAnexos(itens) {
  const paths = [...new Set(itens.flatMap((i) => (i.anexos || []).map((a) => a.path)).filter(Boolean))];
  if (!paths.length) return {};
  const { data } = await S.sb.storage.from(BALDE).createSignedUrls(paths, 3600);
  return Object.fromEntries((data || []).filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
}
function htmlAnexo(a, url) {
  const u = esc(url || '#');
  if (/^image\//.test(a.mime)) return `<a class="ideia-foto" href="${u}" target="_blank" rel="noopener" title="Abrir foto"><img src="${u}" alt="${esc(a.nome || 'Foto')}" loading="lazy"></a>`;
  if (/^audio\//.test(a.mime)) return `<audio src="${u}" controls preload="none"></audio>`;
  if (/^video\//.test(a.mime)) return `<video src="${u}" controls preload="metadata"></video>`;
  return `<a class="doc" href="${u}" target="_blank" rel="noopener">${icon('doc')}<span><b>${esc(a.nome || 'Arquivo')}</b>${a.tamanho ? `<br><span class="tiny muted">${fmtBytes(a.tamanho)}</span>` : ''}</span></a>`;
}
const anexosHtml = (i, links) => (i.anexos || []).length ? `<div class="ideia-anexos">${i.anexos.map((a) => htmlAnexo(a, links[a.path])).join('')}</div>` : '';

/* =====================================================================
   Gerente e funcionário: mandar ideia
   ===================================================================== */
async function formulario() {
  el.innerHTML = `<div class="bar"><div><h2>Melhorar CRM</h2><p class="sub">Viu algo que podia ser mais fácil? Teve uma ideia de função nova? Conte aqui. Vai direto para o administrador do sistema.</p></div></div>
    <form class="panel ideia-form" id="idForm" novalidate>
      <div class="field"><label for="idTxt">Sua ideia</label><textarea id="idTxt" style="min-height:130px" placeholder="Ex.: Seria bom ter um botão para mandar o catálogo inteiro de uma vez no chat."></textarea></div>
      <div class="ideia-acoes">
        <button type="button" class="btn" id="idFoto">${icon('galeria')}Foto</button>
        <button type="button" class="btn" id="idArq">${icon('clipe')}PDF ou arquivo</button>
        <span id="idGravBox"><button type="button" class="btn" id="idGravar">${icon('mic')}Gravar áudio</button></span>
      </div>
      <p class="hint">Pode mandar só texto, só áudio ou tudo junto. Até ${MAX_ANEXOS} anexos de ${MAX_MB} MB cada.</p>
      <div id="idAnexos" class="ideia-pend"></div>
      <div class="err" id="idErro" hidden></div>
      <div class="dlg-actions"><div class="r"><button type="submit" class="btn pri" id="idEnviar">${icon('enviar')}Enviar ideia</button></div></div>
    </form>
    <h3 style="margin:22px 0 10px">Ideias que você já mandou</h3><div id="idMinhas"><div class="empty">Carregando…</div></div>`;
  $('#idFoto').onclick = () => escolher('image/*');
  $('#idArq').onclick = () => escolher('application/pdf,image/*,audio/*,video/*,.doc,.docx,.xls,.xlsx,.txt');
  $('#idGravar').onclick = gravar;
  $('#idForm').onsubmit = (e) => { e.preventDefault(); enviar(); };
  $('#idAnexos').onclick = (e) => { const b = e.target.closest('[data-tirar]'); if (b) { const a = anexos.splice(Number(b.dataset.tirar), 1)[0]; if (a?.url) URL.revokeObjectURL(a.url); desenharPendentes(); } };
  await minhas();
}

function escolher(accept) {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = accept; inp.multiple = true;
  inp.onchange = () => { for (const f of inp.files) adicionar(f); };
  inp.click();
}
function adicionar(f) {
  if (anexos.length >= MAX_ANEXOS) { toast(`No máximo ${MAX_ANEXOS} anexos por ideia.`, true); return; }
  if (f.size > MAX_MB * 1048576) { toast(`"${f.name}" passa de ${MAX_MB} MB.`, true); return; }
  anexos.push({ f, url: URL.createObjectURL(f) });
  desenharPendentes();
}
function desenharPendentes() {
  const box = $('#idAnexos'); if (!box) return;
  box.innerHTML = anexos.map((a, i) => {
    const m = a.f.type || '';
    const prev = /^image\//.test(m) ? `<img src="${a.url}" alt="">` : /^audio\//.test(m) ? `<audio src="${a.url}" controls></audio>` : `${icon('doc')}<span class="small">${esc(a.f.name)}<br><span class="tiny muted">${fmtBytes(a.f.size)}</span></span>`;
    return `<div class="ideia-p">${prev}<button type="button" class="icon-btn" data-tirar="${i}" aria-label="Tirar este anexo" title="Tirar">${icon('x')}</button></div>`;
  }).join('');
}

/* ---------- gravar áudio ---------- */
async function gravar() {
  if (rec) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { toast('Este navegador não grava áudio. Grave no celular e anexe o arquivo.', true); return; }
  if (anexos.length >= MAX_ANEXOS) { toast(`No máximo ${MAX_ANEXOS} anexos por ideia.`, true); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { toast('Não foi possível usar o microfone. Libere o acesso no navegador (cadeado ao lado do endereço).', true); return; }
  const tipo = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
  const r = new MediaRecorder(stream, tipo ? { mimeType: tipo } : undefined);
  const partes = [];
  rec = { r, stream, ini: Date.now(), cancelar: false };
  r.ondataavailable = (e) => e.data.size && partes.push(e.data);
  r.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    const atual = rec; rec = null; clearInterval(atual?.timer); botaoGravar();
    if (!atual || atual.cancelar || !partes.length) return;
    const mime = (r.mimeType || 'audio/webm').split(';')[0];
    const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm';
    adicionar(new File(partes, `audio-${Date.now()}.${ext}`, { type: mime }));
  };
  r.start();
  const box = $('#idGravBox');
  box.innerHTML = `<span class="grav ideia-grav"><i></i><span id="idT">0:00</span> gravando…</span><button type="button" class="btn sm" id="idGX">Cancelar</button><button type="button" class="btn sm pri" id="idGOk">${icon('check')}Parar e anexar</button>`;
  $('#idGX').onclick = () => pararGravacao(true);
  $('#idGOk').onclick = () => pararGravacao(false);
  rec.timer = setInterval(() => {
    const s = Math.floor((Date.now() - (rec?.ini || Date.now())) / 1000); const t = $('#idT');
    if (t) t.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    if (s >= 600) pararGravacao(false); // até 10 minutos
  }, 500);
}
function pararGravacao(cancelar) { if (!rec) return; rec.cancelar = cancelar; try { rec.r.stop(); } catch (e) {} }
function botaoGravar() {
  const box = $('#idGravBox'); if (!box) return;
  box.innerHTML = `<button type="button" class="btn" id="idGravar">${icon('mic')}Gravar áudio</button>`;
  $('#idGravar').onclick = gravar;
}

/* ---------- enviar ---------- */
async function enviar() {
  const texto = $('#idTxt').value.trim(); const err = $('#idErro'); err.hidden = true;
  if (rec) { err.textContent = 'Termine a gravação do áudio antes de enviar (botão "Parar e anexar").'; err.hidden = false; return; }
  if (!texto && !anexos.length) { err.textContent = 'Escreva a ideia ou anexe alguma coisa (foto, arquivo ou áudio).'; err.hidden = false; return; }
  const btn = $('#idEnviar'); btn.disabled = true;
  const subidos = [];
  try {
    for (let i = 0; i < anexos.length; i++) {
      const f = anexos[i].f;
      btn.textContent = anexos.length > 1 ? `Enviando anexo ${i + 1} de ${anexos.length}…` : 'Enviando…';
      const path = `${S.me.id}/${uid()}-${nomeSeguro(f.name)}`;
      const { error } = await S.sb.storage.from(BALDE).upload(path, f, { contentType: f.type || 'application/octet-stream', upsert: false });
      if (error) throw error;
      subidos.push({ path, nome: f.name, mime: f.type || 'application/octet-stream', tamanho: f.size });
    }
    btn.textContent = 'Enviando…';
    await q(S.sb.from('ideias').insert({ texto, anexos: subidos }));
    anexos.forEach((a) => URL.revokeObjectURL(a.url)); anexos = [];
    $('#idTxt').value = ''; desenharPendentes();
    toast('Ideia enviada. Obrigado por ajudar a melhorar o CRM!');
    await minhas();
  } catch (e) {
    if (subidos.length) S.sb.storage.from(BALDE).remove(subidos.map((a) => a.path)).catch(() => {});
    err.textContent = /bucket not found/i.test(String(e?.message)) ? 'A caixa de ideias ainda não foi ligada no banco. Avise o administrador.' : 'Não deu para enviar: ' + (e?.message || e);
    err.hidden = false;
  } finally { btn.disabled = false; btn.innerHTML = `${icon('enviar')}Enviar ideia`; }
}

async function minhas() {
  const box = $('#idMinhas'); if (!box) return;
  try {
    const itens = await q(S.sb.from('ideias').select('*').eq('autor_id', S.me.id).order('criado_em', { ascending: false }).limit(50));
    const links = await linksAnexos(itens);
    box.innerHTML = itens.length ? `<div class="ideia-lista">${itens.map((i) => `<div class="panel ideia">
        <div class="ideia-h"><span class="small muted">${fmtDataHora(i.criado_em)}</span>${i.status === 'nova' ? '<span class="chip">Enviada</span>' : '<span class="chip good">Vista pelo administrador</span>'}</div>
        ${i.texto ? `<div class="ideia-txt">${esc(i.texto)}</div>` : ''}${anexosHtml(i, links)}</div>`).join('')}</div>`
      : '<div class="empty">Você ainda não mandou nenhuma ideia.</div>';
  } catch (e) { box.innerHTML = `<div class="empty">Não deu para carregar: ${esc(e?.message || e)}</div>`; }
}

/* =====================================================================
   Administrador: caixa de ideias
   ===================================================================== */
async function caixa() {
  el.innerHTML = `<div class="bar"><div><h2>Caixa de ideias</h2><p class="sub">O que a equipe das lojas mandou pelo botão "Melhorar CRM".</p></div>
    <div class="bar-r"><select id="idLoja" aria-label="Filtrar por loja"><option value="">Todas as lojas</option></select>
      <div class="seg" id="idFiltro">${[['novas', 'Novas'], ['todas', 'Todas'], ['arquivadas', 'Arquivadas']].map(([k, v]) => `<button type="button" data-f="${k}" aria-pressed="${filtro === k}">${v}</button>`).join('')}</div>
      <button class="btn sm" id="idTodas">${icon('check')}Marcar todas como lidas</button></div></div>
    <div id="idCaixa"><div class="empty">Carregando…</div></div>`;
  $('#idFiltro').onclick = (e) => { const b = e.target.closest('[data-f]'); if (!b) return; filtro = b.dataset.f; destaque = ''; $$('#idFiltro button').forEach((x) => x.setAttribute('aria-pressed', x === b)); desenharCaixa(); };
  $('#idLoja').onchange = (e) => { loja = e.target.value; desenharCaixa(); };
  $('#idTodas').onclick = async () => {
    try { await q(S.sb.from('ideias').update({ status: 'lida' }).eq('status', 'nova')); lista.forEach((i) => { if (i.status === 'nova') i.status = 'lida'; }); desenharCaixa(); contarIdeias(); toast('Tudo marcado como lido'); } catch (er) { falhou(er); }
  };
  $('#idCaixa').onclick = acao;
  if (destaque) filtro = 'todas', $$('#idFiltro button').forEach((x) => x.setAttribute('aria-pressed', x.dataset.f === 'todas'));
  await carregarCaixa();
}
let links = {};
async function carregarCaixa() {
  try {
    lista = await q(S.sb.from('ideias').select('*').order('criado_em', { ascending: false }).limit(500));
    links = await linksAnexos(lista);
    const lojas = [...new Set(lista.map((i) => i.empresa_nome).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    $('#idLoja').innerHTML = '<option value="">Todas as lojas</option>' + lojas.map((n) => `<option ${n === loja ? 'selected' : ''}>${esc(n)}</option>`).join('');
    desenharCaixa(); contarIdeias();
  } catch (e) {
    $('#idCaixa').innerHTML = `<div class="empty">${/ideias/.test(String(e?.message)) && /exist|schema cache/i.test(String(e?.message)) ? 'A caixa de ideias ainda não foi ligada no banco. Rode o arquivo supabase/schema.sql no Supabase (SQL Editor).' : 'Não deu para carregar: ' + esc(e?.message || e)}</div>`;
  }
}
function desenharCaixa() {
  const box = $('#idCaixa'); if (!box) return;
  const vis = lista.filter((i) => (!loja || i.empresa_nome === loja)
    && (i.id === destaque || (filtro === 'novas' ? i.status === 'nova' : filtro === 'arquivadas' ? i.status === 'arquivada' : i.status !== 'arquivada')));
  box.innerHTML = vis.length ? `<div class="ideia-lista">${vis.map((i) => `<div class="panel ideia ${i.status === 'nova' ? 'nova' : ''} ${i.id === destaque ? 'destaque' : ''}" id="ideia-${i.id}">
      <div class="ideia-h">${avatar(i.autor_nome)}<div style="min-width:0;flex:1"><b>${esc(i.autor_nome || 'Sem nome')}</b>
        <div class="small muted">${esc(PAPEL_NOME[i.autor_papel] || i.autor_papel || '—')} · ${esc(i.empresa_nome || 'Sem loja')} · ${fmtDataHora(i.criado_em)}</div></div>
        ${i.status === 'nova' ? '<span class="chip gold">Nova</span>' : i.status === 'arquivada' ? '<span class="chip">Arquivada</span>' : ''}</div>
      ${i.texto ? `<div class="ideia-txt">${esc(i.texto)}</div>` : ''}${anexosHtml(i, links)}
      <div class="ideia-btns">${i.status === 'nova' ? `<button class="btn sm" data-a="lida" data-id="${i.id}">${icon('check')}Marcar como lida</button>` : ''}
        ${i.status === 'arquivada' ? `<button class="btn sm" data-a="lida" data-id="${i.id}">Tirar do arquivo</button>` : `<button class="btn sm" data-a="arquivada" data-id="${i.id}">Arquivar</button>`}
        <button class="btn sm ghost" data-a="apagar" data-id="${i.id}">${icon('lixo')}Apagar</button></div></div>`).join('')}</div>`
    : `<div class="empty">${filtro === 'novas' ? 'Nenhuma ideia nova. Quando alguém mandar, aparece aqui e você recebe um aviso no sino.' : 'Nada por aqui.'}</div>`;
  if (destaque) setTimeout(() => $('#ideia-' + destaque)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
}
async function acao(e) {
  const b = e.target.closest('[data-a]'); if (!b) return;
  const i = lista.find((x) => x.id === b.dataset.id); if (!i) return;
  try {
    if (b.dataset.a === 'apagar') {
      if (!(await confirmar('Apagar esta ideia?', 'A ideia e os anexos dela somem de vez. Se quiser só tirar da frente, use Arquivar.', 'Apagar', true))) return;
      const paths = (i.anexos || []).map((a) => a.path).filter(Boolean);
      if (paths.length) await S.sb.storage.from(BALDE).remove(paths);
      await q(S.sb.from('ideias').delete().eq('id', i.id));
      lista = lista.filter((x) => x.id !== i.id); toast('Ideia apagada');
    } else {
      await q(S.sb.from('ideias').update({ status: b.dataset.a }).eq('id', i.id));
      i.status = b.dataset.a;
    }
    desenharCaixa(); contarIdeias();
  } catch (er) { falhou(er); }
}
