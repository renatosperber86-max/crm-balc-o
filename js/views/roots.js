// Root personalizado: o administrador cria versões das telas (Root 2, Root 3...) e escolhe qual cada loja usa
import { S, $, esc, q, abrir, rodape, toast, falhou, confirmar, fmtDataHora, icon } from '../core.js';
import { carregarEmpresas } from '../app.js';
import { R, rootCarregar, criarRoot, editar } from '../root.js';

let el;
export default {
  async render(root) {
    el = root;
    await rootCarregar();
    desenhar();
  },
};

function desenhar() {
  if (R.semTabela) {
    el.innerHTML = `<div class="bar"><div><h2>Root personalizado</h2><p class="sub">Telas editadas por você</p></div></div>
      <div class="panel"><div class="panel-h"><div><h3>Falta um passo no banco de dados</h3></div></div>
        <p>Para guardar os roots, rode no Supabase o arquivo <b>supabase/root-personalizado.sql</b> (SQL Editor, New query, colar tudo, Run). Depois recarregue esta página.</p></div>`;
    return;
  }
  const usam = (id) => S.empresas.filter((e) => e.root_id === id).map((e) => e.nome);
  el.innerHTML = `<div class="bar"><div><h2>Root personalizado</h2><p class="sub">Crie versões das telas: esconda, mude de lugar, troque ou deixe flutuando qualquer botão ou quadro</p></div>
      <div class="bar-r"><button class="btn pri" id="rtNovo">${icon('mais2')}Novo root</button></div></div>
    <div class="panel"><div class="panel-h"><div><h3>Seus roots</h3><p>Clique em <b>Editar telas</b>, depois clique em cima de qualquer botão ou quadro. Aparece um <b>✕</b> para esconder (o item fica guardado e volta quando quiser), setas para mudar a ordem, <b>Trocar</b> e <b>Flutuante</b>.</p></div></div>
      <div class="rt-lista">
        <div class="row"><div class="main-c"><div class="t">Padrão <span class="chip">Nunca muda</span></div><div class="s">O jeito original do sistema. Lojas usando: ${esc(S.empresas.filter((e) => !e.root_id || !R.roots.some((r) => r.id === e.root_id)).map((e) => e.nome).join(', ') || 'nenhuma')}</div></div>
          <button class="btn sm" data-rt="copiar:">Fazer uma cópia</button></div>
        ${R.roots.map((r) => `<div class="row"><div class="main-c"><div class="t">${esc(r.nome)}</div><div class="s">Alterado em ${fmtDataHora(r.atualizado_em || r.criado_em)} · ${resumo(r)} · Lojas usando: ${esc(usam(r.id).join(', ') || 'nenhuma')}</div></div>
          <button class="btn sm pri" data-rt="editar:${r.id}">Editar telas</button>
          <button class="btn sm" data-rt="nome:${r.id}">Renomear</button>
          <button class="btn sm" data-rt="copiar:${r.id}">Duplicar</button>
          <button class="btn sm danger" data-rt="apagar:${r.id}">Excluir</button></div>`).join('')}
      </div>
      ${R.roots.length ? '' : '<p class="hint" style="margin-top:8px">Você ainda não tem nenhum root. Clique em <b>Novo root</b>: ele nasce igual ao Padrão.</p>'}</div>
    <div class="panel"><div class="panel-h"><div><h3>Qual root cada loja usa</h3><p>Os vendedores e gerentes da loja veem as telas do root escolhido quando abrirem ou recarregarem o CRM.</p></div></div>
      <div class="rt-lista">${S.empresas.map((e) => `<div class="row"><div class="main-c"><div class="t">${esc(e.nome)}</div></div>
        <select data-emp="${e.id}" aria-label="Root da loja ${esc(e.nome)}"><option value="">Padrão</option>${R.roots.map((r) => `<option value="${r.id}" ${e.root_id === r.id ? 'selected' : ''}>${esc(r.nome)}</option>`).join('')}</select></div>`).join('') || '<div class="empty">Nenhuma loja cadastrada.</div>'}</div></div>`;

  $('#rtNovo').onclick = async () => { const r = await criarRoot(); if (r) desenhar(); };
  el.onclick = async (e) => {
    const b = e.target.closest('[data-rt]'); if (!b) return;
    const [acao, id] = b.dataset.rt.split(':'); const r = R.roots.find((x) => x.id === id);
    if (acao === 'editar') editar(id);
    else if (acao === 'copiar') { const n = await criarRoot(null, r || null); if (n) desenhar(); }
    else if (acao === 'nome') renomear(r);
    else if (acao === 'apagar') {
      if (!(await confirmar(`Excluir ${r.nome}?`, 'As lojas que usam este root voltam para o Padrão. O Padrão e os outros roots não mudam.', 'Excluir', true))) return;
      try { await q(S.sb.from('roots').delete().eq('id', r.id)); await carregarEmpresas(); await rootCarregar(); desenhar(); toast('Root excluído'); } catch (er) { falhou(er); }
    }
  };
  el.onchange = async (e) => {
    const s = e.target.closest('[data-emp]'); if (!s) return;
    try {
      await q(S.sb.from('empresas').update({ root_id: s.value || null }).eq('id', s.dataset.emp));
      await carregarEmpresas(); await rootCarregar(); desenhar();
      toast('Pronto. A loja passa a ver ' + (s.value ? R.roots.find((r) => r.id === s.value)?.nome : 'o Padrão'));
    } catch (er) { falhou(er); }
  };
}
function resumo(r) {
  let oc = 0, fl = 0, ord = 0;
  for (const c of Object.values(r.layout?.telas || {})) { oc += (c.ocultos || []).length; fl += Object.keys(c.flut || {}).length; ord += (c.ordem || []).length ? 1 : 0; }
  if (!oc && !fl && !ord) return 'igual ao Padrão';
  return [oc && `${oc} escondido(s)`, fl && `${fl} flutuante(s)`, ord && `ordem mudada em ${ord} lugar(es)`].filter(Boolean).join(', ');
}
function renomear(r) {
  abrir(`<h3>Renomear root</h3><div class="field"><label for="rtN">Nome</label><input id="rtN" name="nome" required maxlength="60" value="${esc(r.nome)}"></div>${rodape()}`,
    async (d) => { await q(S.sb.from('roots').update({ nome: d.nome.trim() }).eq('id', r.id)); r.nome = d.nome.trim(); desenhar(); toast('Nome salvo'); });
}
