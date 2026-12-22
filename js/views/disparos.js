// Disparos: uma mensagem para vários clientes (gerente e administrador).
// A tela monta a lista e mostra o custo; quem confere e grava é o banco
// (supabase/disparos.sql) e quem envia, aos poucos, é o servidor (api/automacao.js).
import { S, $, $$, esc, q, rpc, api, buscarTudo, abrir, rodape, confirmar, toast, falhou, msgErro, icon, brl, num, norm, debounce,
  fmtTel, fmtDataHora, fmtQuando, nomePessoa, opcoesPessoas, etiquetaHtml, isAdmin } from '../core.js';
import { empresaAtual, irPara } from '../app.js';

const LIMITE = 5000;
// preço por mensagem cobrado pela Meta no Brasil, arredondado para cima; a loja pode ajustar na tela
const PRECOS = { MARKETING: 0.35, UTILITY: 0.04 };
const CATEGORIA = { MARKETING: 'Promoção', UTILITY: 'Aviso' };
const ST = { agendado: ['info', 'Agendado'], enviando: ['gold', 'Enviando'], pausado: ['rust', 'Pausado'], concluido: ['good', 'Concluído'], cancelado: ['mute', 'Cancelado'] };
const EXEMPLO = 'Oi, {nome}! Chegou novidade aqui na loja e separei uma condição especial para você esta semana. Quer que eu mande as fotos?\n\nPara não receber mais promoções, responda SAIR.';

let el, lista = [], nums = new Map(), relogio = null;
let N = null; // disparo que está sendo montado

export default {
  async render(root, arg) { el = root; N = null; await telaLista(); if (arg) detalhes(arg); },
  mudarArg(arg) { if (N) return; telaLista().then(() => { if (arg) detalhes(arg); }); },
  sair() { clearTimeout(relogio); relogio = null; N = null; },
};
const precoDe = (cat) => { const p = empresaAtual()?.config?.disparo_precos?.[cat]; return Number(p ?? PRECOS[cat] ?? PRECOS.MARKETING); };
const primeiroNome = (n) => { const p = String(n || '').trim().split(/\s+/)[0] || ''; return /^\p{L}/u.test(p) ? p : 'cliente'; };
const plural = (n, um, varios) => `${num(n)} ${n === 1 ? um : varios}`;

/* =====================================================================
   Lista dos disparos
   ===================================================================== */
async function telaLista() {
  el.innerHTML = `<div class="bar"><div><h2>Disparos</h2><p class="sub">Mande uma mensagem para vários clientes de uma vez e veja quem recebeu, leu e respondeu.</p></div>
    <div class="bar-r"><button class="btn" id="dpPreco">Preço por mensagem</button><button class="btn pri" id="dpNovo">${icon('mais2')}Novo disparo</button></div></div>
    ${S.waConta ? '' : '<div class="cv-aviso" style="border-radius:10px;margin-bottom:14px"><span>O WhatsApp ainda não está conectado, então os disparos ficam em <b>modo de teste</b>: a mensagem aparece no chat do CRM, mas não chega no celular do cliente e não custa nada.</span></div>'}
    <div id="dpLista"><div class="empty">Carregando…</div></div>`;
  $('#dpNovo').onclick = novo;
  $('#dpPreco').onclick = formPreco;
  $('#dpLista').onclick = (e) => {
    const a = e.target.closest('[data-acao]'); if (a) { acao(a.dataset.id, a.dataset.acao); return; }
    const v = e.target.closest('[data-ver]'); if (v) detalhes(v.dataset.ver);
  };
  await carregar();
}
async function carregar(silencioso) {
  clearTimeout(relogio);
  try {
    const [l, r] = await Promise.all([
      q(S.sb.from('disparos').select('*').eq('empresa_id', S.empresaId).order('criado_em', { ascending: false }).limit(100)),
      rpc('resumo_disparos', { p_empresa: S.empresaId }),
    ]);
    lista = l; nums = new Map(r.map((x) => [x.disparo_id, x]));
    desenharLista();
  } catch (e) {
    if (faltaInstalar(e)) { const b = $('#dpLista'); if (b) b.innerHTML = avisoInstalar(); $('#dpNovo') && ($('#dpNovo').disabled = true); $('#dpPreco') && ($('#dpPreco').disabled = true); return; }
    if (!silencioso) falhou(e);
  }
  // enquanto houver envio em andamento, a tela se atualiza sozinha
  if ($('#dpLista') && lista.some((d) => ['enviando', 'agendado'].includes(d.status))) relogio = setTimeout(() => carregar(true), 5000);
}
const faltaInstalar = (e) => /42P01|PGRST20[25]|schema cache|does not exist/i.test(`${e?.code || ''} ${e?.message || ''}`);
const avisoInstalar = () => `<div class="empty">${isAdmin() ? 'Falta um passo para ligar os disparos: rode o arquivo <b>supabase/disparos.sql</b> no SQL Editor do Supabase e atualize esta página.' : 'Os disparos ainda não foram ligados. Fale com o administrador do sistema.'}</div>`;

function desenharLista() {
  const box = $('#dpLista'); if (!box) return;
  if (!lista.length) { box.innerHTML = '<div class="empty">Nenhum disparo ainda. Clique em <b>Novo disparo</b>, escolha os clientes por etiqueta e veja o custo antes de enviar.</div>'; return; }
  box.innerHTML = lista.map((d) => {
    const n = nums.get(d.id) || {}; const [cor, nome] = ST[d.status];
    const feitos = d.total - Number(n.pendentes || 0); const pc = d.total ? Math.round(feitos / d.total * 100) : 0;
    const quando = d.status === 'agendado' && new Date(d.enviar_em) > new Date() ? 'Sai em ' + fmtDataHora(d.enviar_em) : 'Criado ' + fmtDataHora(d.criado_em);
    const ativo = ['agendado', 'enviando'].includes(d.status);
    return `<div class="panel dp-item"><div class="panel-h" style="margin-bottom:8px"><div><h3>${esc(d.nome)} <span class="chip ${cor}">${nome}</span>${d.teste ? ' <span class="chip mute">Teste</span>' : ''}</h3>
        <p>${quando}${isAdmin() || d.criado_por !== S.me.id ? ' · por ' + esc(d.criado_por === S.me.id ? 'você' : nomePessoa(d.criado_por)) : ''} · ${plural(d.total, 'cliente', 'clientes')} · ${d.teste ? 'sem custo' : 'custo até agora ' + brl(Number(n.enviadas || 0) * d.preco)}</p></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${ativo ? `<button class="btn sm" data-acao="pausar" data-id="${d.id}">Pausar</button>` : ''}
        ${d.status === 'pausado' ? `<button class="btn sm pri" data-acao="continuar" data-id="${d.id}">Continuar</button>` : ''}
        ${ativo || d.status === 'pausado' ? `<button class="btn sm danger" data-acao="cancelar" data-id="${d.id}">Cancelar</button>` : ''}
        <button class="btn sm" data-ver="${d.id}">Ver clientes</button></div></div>
      ${d.motivo ? `<div class="err" style="margin-bottom:8px">Pausado: ${esc(d.motivo)}</div>` : ''}
      ${ativo || d.status === 'pausado' ? `<div class="dp-barra" role="progressbar" aria-valuenow="${pc}" aria-valuemin="0" aria-valuemax="100" aria-label="Andamento"><i style="width:${pc}%"></i></div><p class="hint" style="margin:4px 0 8px">${num(feitos)} de ${num(d.total)}</p>` : ''}
      <div class="dp-nums">${[['Enviadas', n.enviadas], ...(d.teste ? [] : [['Entregues', n.entregues], ['Lidas', n.lidas]]), ['Responderam', n.respostas], ['Saíram da lista', n.sairam], ['Não enviadas', Number(n.erros || 0) + Number(n.puladas || 0)]]
        .map(([t, v]) => `<div><b>${num(v)}</b><span>${t}</span></div>`).join('')}</div></div>`;
  }).join('');
}
async function acao(id, a) {
  const d = lista.find((x) => x.id === id); if (!d) return;
  if (a === 'cancelar' && !(await confirmar('Cancelar este disparo?', `Quem ainda não recebeu não vai receber. O que já saiu não volta. Não dá para retomar depois.`, 'Cancelar disparo', true))) return;
  try { await rpc('controlar_disparo', { p_disparo: id, p_acao: a }); toast({ pausar: 'Disparo pausado', continuar: 'Disparo retomado', cancelar: 'Disparo cancelado' }[a]); if (a === 'continuar') empurrar(); }
  catch (e) { falhou(e); }
  carregar(true);
}
// acorda o servidor sem esperar o próximo minuto
const empurrar = () => fetch('/api/automacao', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"acao":"processar"}' }).catch(() => {}).then(() => { if ($('#dpLista')) carregar(true); });

async function detalhes(id) {
  const d = lista.find((x) => x.id === id); if (!d) return;
  try {
    const envios = await buscarTudo('disparo_envios', (x) => x.eq('disparo_id', id), 'id,status,erro,enviado_em,cliente:clientes(nome,whatsapp),mensagem:mensagens(status,erro,texto,conversa_id)', 'id');
    const NOME = { pendente: ['mute', 'Aguardando'], enviando: ['gold', 'Enviando'], enviada: ['info', 'Enviada'], entregue: ['info', 'Entregue'], lida: ['good', 'Lida'], nao_enviada: ['mute', 'Só no CRM (teste)'], erro: ['bad', 'Não enviada'], pulada: ['mute', 'Pulada'], cancelada: ['mute', 'Cancelada'] };
    const linha = (e) => { const st = e.status === 'enviada' ? (e.mensagem?.status || 'enviada') : e.status; const [c, t] = NOME[st] || NOME.enviada; const er = e.erro || (st === 'erro' && e.mensagem?.erro) || '';
      return `<div class="row"><div class="main-c"><div class="t">${esc(e.cliente?.nome || 'Contato excluído')}</div><div class="s">${esc(fmtTel(e.cliente?.whatsapp))}${e.enviado_em ? ' · ' + fmtQuando(e.enviado_em) : ''}${er ? ' · ' + esc(er) : ''}</div></div><span class="chip ${c}">${t}</span>${e.mensagem?.conversa_id ? `<a class="btn sm" href="#/chat/${e.mensagem.conversa_id}" data-chat>Conversa</a>` : ''}</div>`; };
    const f = abrir(`<div class="dlg-h"><div><h3>${esc(d.nome)}</h3><p class="hint">${d.modelo ? 'Modelo ' + esc(d.modelo) : 'Modo de teste'} · ${plural(d.total, 'cliente', 'clientes')}</p></div><button type="button" class="icon-btn" id="f-cancel" aria-label="Fechar">${icon('x')}</button></div>
      <div class="dp-bolha">${esc(preencher(d.corpo, d.params))}</div>
      <div class="list" style="max-height:52vh;overflow-y:auto">${envios.slice(0, 500).map(linha).join('')}</div>${envios.length > 500 ? `<p class="hint">Mostrando os primeiros 500 de ${num(envios.length)}.</p>` : ''}`, null, null, { semFoco: true, largo: true });
    f.querySelectorAll('[data-chat]').forEach((a) => a.addEventListener('click', () => $('#dlg').close()));
  } catch (e) { falhou(e); }
}
function preencher(corpo, params, nome) {
  const ns = variaveis(corpo);
  const t = String(corpo).replace(/\{\{\s*(\d+)\s*\}\}/g, (tudo, n) => params?.[ns.indexOf(Number(n))] || tudo);
  return nome ? t.replace(/\{nome\}/gi, () => primeiroNome(nome)) : t;
}
const variaveis = (t) => [...new Set([...String(t).matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((x) => Number(x[1])))].sort((a, b) => a - b);

function formPreco() {
  abrir(`<h3>Preço por mensagem</h3><p class="hint">Serve só para calcular o custo na tela. Quem cobra é a Meta, no cartão cadastrado na conta do WhatsApp da loja. Confira o valor atual no painel da Meta.</p>
    <div class="fields2"><div class="field"><label for="ppM">Promoção (R$)</label><input id="ppM" name="m" type="number" min="0" step="0.0001" required value="${precoDe('MARKETING')}"></div>
    <div class="field"><label for="ppU">Aviso (R$)</label><input id="ppU" name="u" type="number" min="0" step="0.0001" required value="${precoDe('UTILITY')}"></div></div>${rodape()}`,
  async (d) => {
    const r = await rpc('salvar_config', { p_empresa: S.empresaId, p_config: { disparo_precos: { MARKETING: Number(d.m), UTILITY: Number(d.u) } } });
    const e = empresaAtual(); if (e) e.config = r; toast('Preço salvo');
  });
}

/* =====================================================================
   Novo disparo
   ===================================================================== */
async function novo() {
  clearTimeout(relogio);
  N = { modo: 'etq', etqs: new Set(), resp: '', fora: new Set(), clientes: [], etqDe: new Map(), modelos: [], modelo: null, erroModelos: '', corpo: EXEMPLO, params: [], busca: '' };
  const eu = N;
  el.innerHTML = '<div class="empty">Carregando clientes…</div>';
  try {
    const porEmp = (x) => x.eq('empresa_id', S.empresaId);
    const [cl, ce, md] = await Promise.all([
      buscarTudo('clientes', porEmp, 'id,nome,whatsapp,bloqueado,nao_disparo,responsavel_id', 'nome'),
      buscarTudo('cliente_etiquetas', porEmp, 'cliente_id,etiqueta_id', null),
      S.waConta ? api('whatsapp-admin', { acao: 'modelos', empresa_id: S.empresaId }).catch((e) => ({ modelos: [], erro: msgErro(e) })) : { modelos: [] },
    ]);
    if (N !== eu) return;
    N.clientes = cl; N.modelos = md.modelos; N.erroModelos = md.erro || '';
    for (const r of ce) { if (!N.etqDe.has(r.cliente_id)) N.etqDe.set(r.cliente_id, new Set()); N.etqDe.get(r.cliente_id).add(r.etiqueta_id); }
  } catch (e) { falhou(e); N = null; telaLista(); return; }
  const cont = new Map(); for (const s of N.etqDe.values()) for (const id of s) cont.set(id, (cont.get(id) || 0) + 1);
  const cats = new Map(); for (const e of S.etiquetas) { if (!cats.has(e.categoria)) cats.set(e.categoria, []); cats.get(e.categoria).push(e); }
  if (!S.etiquetas.length) N.modo = 'todos';
  el.innerHTML = `<div class="bar"><div><h2>Novo disparo</h2><p class="sub">Escolha quem recebe, monte a mensagem e confira o custo. Nada sai antes de você confirmar.</p></div><div class="bar-r"><button class="btn" id="dnVoltar">${icon('voltar')}Voltar</button></div></div>
    <div class="dp-novo"><div>
      <div class="panel"><div class="panel-h"><div><h3>1. Quem vai receber</h3></div></div>
        <label class="check-line"><input type="radio" name="dnModo" value="etq" ${N.modo === 'etq' ? 'checked' : ''} ${S.etiquetas.length ? '' : 'disabled'}> Clientes com uma destas etiquetas</label>
        <div id="dnEtqs" class="dp-etqs">${[...cats.entries()].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR')).map(([c, es]) => `<div><span class="lbl">${esc(c)}</span>${es.map((e) => `<label class="check-line"><input type="checkbox" data-etq="${e.id}"> ${etiquetaHtml(e)} <span class="small muted">${num(cont.get(e.id) || 0)}</span></label>`).join('')}</div>`).join('') || '<p class="hint">Nenhuma etiqueta criada. Crie em Etiquetas para separar os clientes por grupo.</p>'}</div>
        <label class="check-line"><input type="radio" name="dnModo" value="todos" ${N.modo === 'todos' ? 'checked' : ''}> Todos os contatos</label>
        <div class="field" style="margin-top:12px;max-width:320px"><label for="dnResp">Só os clientes de</label><select id="dnResp"><option value="">Toda a equipe</option>${opcoesPessoas('')}</select></div>
        <div id="dnQuem" style="margin-top:12px"></div></div>
      <div class="panel"><div class="panel-h"><div><h3>2. Mensagem</h3></div></div><div id="dnMsg"></div></div>
      <div class="panel"><div class="panel-h"><div><h3>3. Quando enviar</h3></div></div>
        <div class="fields2"><div class="field"><label for="dnNome">Nome do disparo (só você vê)</label><input id="dnNome" maxlength="120" placeholder="Ex.: Promoção de Natal"></div>
        <div class="field"><label for="dnQuando">Agendar para (vazio = agora)</label><input id="dnQuando" type="datetime-local"></div></div></div>
    </div><aside class="panel dp-resumo" id="dnResumo"></aside></div>`;
  $('#dnVoltar').onclick = () => { N = null; telaLista(); };
  $$('[name=dnModo]').forEach((r) => (r.onchange = () => { N.modo = r.value; quem(); }));
  $('#dnEtqs').onchange = (e) => {
    const c = e.target.closest('[data-etq]'); if (!c) return;
    if (c.checked) N.etqs.add(c.dataset.etq); else N.etqs.delete(c.dataset.etq);
    N.modo = 'etq'; $('[name=dnModo][value=etq]').checked = true; quem();
  };
  $('#dnResp').onchange = (e) => { N.resp = e.target.value; quem(); };
  mensagem(); quem();
}

// separa quem recebe de quem fica de fora (o banco confere tudo de novo na hora de criar)
function separar() {
  const base = N.clientes.filter((c) => (N.modo === 'todos' || [...(N.etqDe.get(c.id) || [])].some((e) => N.etqs.has(e))) && (!N.resp || c.responsavel_id === N.resp));
  const semZap = base.filter((c) => !c.whatsapp).length;
  const sairam = base.filter((c) => c.whatsapp && c.nao_disparo).length;
  const bloq = base.filter((c) => c.whatsapp && !c.nao_disparo && c.bloqueado).length;
  const podem = base.filter((c) => c.whatsapp && !c.nao_disparo && !c.bloqueado);
  return { podem, vao: podem.filter((c) => !N.fora.has(c.id)), semZap, sairam, bloq };
}
function quem() {
  const s = separar();
  const foras = [s.semZap && plural(s.semZap, 'sem WhatsApp', 'sem WhatsApp'), s.sairam && plural(s.sairam, 'saiu da lista', 'saíram da lista'), s.bloq && plural(s.bloq, 'bloqueado', 'bloqueados')].filter(Boolean);
  $('#dnQuem').innerHTML = `<p style="margin:0"><b id="dnConta"></b></p>${foras.length ? `<p class="hint">Ficam de fora: ${foras.join(', ')}.</p>` : ''}
    ${s.podem.length ? `<details id="dnDet"><summary class="small" style="cursor:pointer;color:var(--accent);font-weight:600;margin-top:6px">Ver a lista e tirar alguém</summary>
      <input type="search" id="dnBusca" placeholder="Buscar pelo nome" aria-label="Buscar cliente" style="margin:8px 0"><div id="dnLista" style="max-height:260px;overflow-y:auto"></div></details>` : ''}`;
  if (s.podem.length) {
    N.busca = '';
    const des = () => {
      const l = s.podem.filter((c) => !N.busca || norm(c.nome).includes(norm(N.busca)));
      $('#dnLista').innerHTML = l.slice(0, 200).map((c) => `<label class="check-line" style="padding:4px 2px"><input type="checkbox" data-cli="${c.id}" ${N.fora.has(c.id) ? '' : 'checked'}> ${esc(c.nome)} <span class="small muted">${esc(fmtTel(c.whatsapp))}</span></label>`).join('')
        + (l.length > 200 ? `<p class="hint">Mostrando 200 de ${num(l.length)}. Use a busca para achar os outros.</p>` : '');
    };
    des();
    $('#dnBusca').oninput = debounce((e) => { N.busca = e.target.value; des(); }, 200);
    $('#dnLista').onchange = (e) => { const c = e.target.closest('[data-cli]'); if (!c) return; if (c.checked) N.fora.delete(c.dataset.cli); else N.fora.add(c.dataset.cli); resumo(); };
  }
  resumo();
}

function mensagem() {
  const box = $('#dnMsg');
  if (!S.waConta) {
    box.innerHTML = `<div class="field"><label for="dnCorpo">Texto</label><textarea id="dnCorpo" maxlength="1024" style="min-height:140px">${esc(N.corpo)}</textarea></div>
      <p class="hint">Escreva <b>{nome}</b> onde quer o primeiro nome do cliente. Com o WhatsApp conectado, em vez de escrever aqui você escolhe um modelo aprovado pela Meta.</p>`;
    $('#dnCorpo').oninput = (e) => { N.corpo = e.target.value; resumo(); };
    return;
  }
  const uso = N.modelos.filter((m) => !m.motivo), nao = N.modelos.filter((m) => m.motivo);
  box.innerHTML = N.erroModelos ? `<div class="err">${esc(N.erroModelos)}</div>`
    : `${uso.length ? `<div class="field"><label for="dnMod">Modelo aprovado pela Meta</label><select id="dnMod"><option value="">Escolha…</option>${uso.map((m, i) => `<option value="${i}">${esc(m.nome)} (${CATEGORIA[m.categoria] || esc(m.categoria)}, ${esc(m.idioma)})</option>`).join('')}</select></div>`
      : '<div class="empty">Nenhum modelo pronto para usar. Crie um no Gerenciador do WhatsApp da Meta (só texto, categoria Marketing para promoção) e espere a aprovação.</div>'}
      ${nao.length ? `<details style="margin-top:8px"><summary class="small muted" style="cursor:pointer">${plural(nao.length, 'modelo ainda não funciona', 'modelos ainda não funcionam')} nos disparos</summary><ul class="small muted">${nao.map((m) => `<li>${esc(m.nome)}: ${esc(m.motivo)}</li>`).join('')}</ul></details>` : ''}<div id="dnCampos"></div>`;
  $('#dnMod') && ($('#dnMod').onchange = (e) => {
    N.modelo = e.target.value === '' ? null : uso[Number(e.target.value)];
    const vs = N.modelo ? variaveis(N.modelo.corpo) : [];
    N.params = vs.map((_, i) => (i === 0 ? '{nome}' : ''));
    $('#dnCampos').innerHTML = vs.length ? `<p class="hint" style="margin:10px 0 6px">Preencha os campos do modelo. Escreva <b>{nome}</b> para usar o primeiro nome de cada cliente.</p>${vs.map((v, i) => `<div class="field" style="margin-bottom:8px"><label for="dnP${i}">Campo {{${v}}}</label><input id="dnP${i}" data-p="${i}" maxlength="300" value="${esc(N.params[i])}"></div>`).join('')}` : '';
    $$('[data-p]').forEach((x) => (x.oninput = () => { N.params[Number(x.dataset.p)] = x.value; resumo(); }));
    resumo();
  });
}

function resumo() {
  const s = separar(); const n = s.vao.length; const real = !!S.waConta; const m = N.modelo;
  const c = $('#dnConta'); if (c) c.textContent = n ? plural(n, 'cliente vai receber', 'clientes vão receber') : (N.modo === 'etq' && !N.etqs.size ? 'Marque pelo menos uma etiqueta.' : 'Nenhum cliente para receber.');
  const corpo = real ? m?.corpo || '' : N.corpo;
  const texto = preencher(corpo, N.params, s.vao[0]?.nome || 'Maria');
  const preco = real ? precoDe(m?.categoria || 'MARKETING') : 0;
  const temSair = /\b(sair|parar)\b/i.test([corpo, m?.rodape, ...(m?.botoes || [])].join(' '));
  const pronto = n > 0 && n <= LIMITE && corpo.trim() && (!real || (m && N.params.every((p) => p.trim())));
  const ok = $('#dnOk')?.checked;
  $('#dnResumo').innerHTML = `<h3>Conferir</h3>
    <div class="dp-fone"><div class="dp-bolha">${texto.trim() ? `${m?.titulo ? `<b>${esc(m.titulo)}</b>\n` : ''}${esc(texto)}${m?.rodape ? `\n<span class="small muted">${esc(m.rodape)}</span>` : ''}` : '<span class="muted">A mensagem aparece aqui.</span>'}</div>${(m?.botoes || []).map((b) => `<div class="dp-botao">${esc(b)}</div>`).join('')}</div>
    <div class="dp-custo"><span>Clientes</span><b>${num(n)}</b><span>Preço por mensagem</span><b>${real ? 'R$ ' + preco.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) : 'Teste'}</b><span>Custo estimado</span><b class="tot">${brl(n * preco)}</b></div>
    ${real ? '<p class="hint">A Meta cobra só as mensagens entregues, direto na conta do WhatsApp da loja.</p>' : ''}
    ${n > LIMITE ? `<div class="err">O limite é de ${num(LIMITE)} clientes por disparo. Divida em mais de um.</div>` : ''}
    ${corpo && !temSair && (!real || m?.categoria === 'MARKETING') ? '<p class="small" style="color:var(--rust);margin:8px 0 0">A mensagem não diz como sair da lista. Coloque "Responda SAIR para não receber mais" para diminuir as denúncias.</p>' : ''}
    ${real && n > 250 ? '<p class="small" style="color:var(--rust);margin:8px 0 0">Número novo costuma ter limite de 250 clientes por dia na Meta. Confira o limite do seu antes de enviar.</p>' : ''}
    <label class="check-line" style="margin:12px 0;align-items:flex-start"><input type="checkbox" id="dnOk" ${ok ? 'checked' : ''} style="margin-top:3px"> <span>Estes clientes aceitaram receber mensagens da loja.</span></label>
    <button class="btn pri" id="dnEnviar" style="width:100%;justify-content:center" ${pronto && ok ? '' : 'disabled'}>${icon('enviar')}Revisar e enviar</button>`;
  $('#dnOk').onchange = resumo;
  $('#dnEnviar').onclick = () => criar(s.vao, corpo, preco, real).catch(falhou);
}

async function criar(vao, corpo, preco, real) {
  const nome = $('#dnNome').value.trim(); if (!nome) { toast('Dê um nome ao disparo.', true); $('#dnNome').focus(); return; }
  const qd = $('#dnQuando').value ? new Date($('#dnQuando').value) : null;
  if (qd && qd < new Date()) { toast('Escolha um horário que ainda não passou.', true); $('#dnQuando').focus(); return; }
  const qt = plural(vao.length, 'cliente', 'clientes');
  const txt = `${qd ? `A mensagem sai em ${fmtDataHora(qd)}` : 'A mensagem começa a sair agora'} para ${qt}. ${real ? `Custo estimado: ${brl(vao.length * preco)}. Mensagem enviada não volta.` : 'Modo de teste: fica só no CRM, não chega no celular do cliente e não custa nada.'}`;
  if (!(await confirmar(`Enviar para ${qt}?`, txt, qd ? 'Agendar disparo' : 'Enviar agora'))) return;
  const b = $('#dnEnviar'); if (b.disabled) return; b.disabled = true;
  let id;
  try {
    id = await rpc('criar_disparo', { p_empresa: S.empresaId, p_nome: nome, p_modelo: N.modelo?.nome || '', p_idioma: N.modelo?.idioma || 'pt_BR', p_categoria: N.modelo?.categoria || 'MARKETING',
      p_corpo: corpo, p_params: real ? N.params.map((p) => p.trim()) : [], p_preco: preco, p_enviar_em: qd ? qd.toISOString() : null, p_clientes: vao.map((c) => c.id) });
  } catch (e) { b.disabled = false; throw e; }
  N = null; toast(qd ? 'Disparo agendado' : 'Disparo criado. As mensagens saem aos poucos.');
  if (location.hash !== '#/disparos') irPara('#/disparos', true); else await telaLista();
  if (id && !qd) empurrar();
}
