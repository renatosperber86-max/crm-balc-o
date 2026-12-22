// Automações do CRM.
//   acao "processar": chamada a cada minuto pelo relógio do banco (e pelos navegadores com o CRM aberto).
//     Envia mensagens agendadas, avisa clientes esperando, cria lembretes de retorno e distribui a fila.
//     Também envia os disparos (uma mensagem para vários clientes), um pouco por minuto.
//     A cada 10 minutos, apaga as mídias com mais de 6 meses (menos as das conversas salvas ou favoritas).
//     Não precisa de login: só faz o trabalho que já está vencido e devolve apenas números.
//   acao "encerrou": chamada quando alguém encerra um atendimento; manda a pesquisa de satisfação.
import { admin, comoUsuario, configurado, falha, corpo, quemChamou, enviarSaida, tirarDosDisparos } from './_comum.js';

const PESQUISA_PADRAO = 'Obrigado pelo contato! De 1 a 5, como você avalia o nosso atendimento? Responda só com o número.';

export default async function handler(req, res) {
  if (req.method !== 'POST') return falha(res, 405, 'Método não permitido.');
  if (!configurado()) return falha(res, 500, 'Servidor sem configuração.');
  const sb = admin();
  const b = corpo(req);
  try {
    if (b.acao === 'processar') return res.status(200).json(await processar(sb));
    if (b.acao === 'encerrou') {
      const eu = await quemChamou(req, res, sb); if (!eu) return;
      const { data: conv } = await comoUsuario(eu.token).from('conversas').select('*').eq('id', b.conversa_id || '').maybeSingle();
      if (!conv) return falha(res, 404, 'Conversa não encontrada.');
      if (conv.status !== 'encerrada') return res.status(200).json({ enviada: false });
      const { data: emp } = await sb.from('empresas').select('config').eq('id', conv.empresa_id).single();
      const cfg = emp?.config || {};
      if (!cfg.pesquisa_ativa) return res.status(200).json({ enviada: false });
      const { data: cli } = await sb.from('clientes').select('*').eq('id', conv.cliente_id).single();
      if (cli.bloqueado) return res.status(200).json({ enviada: false });
      const r = await enviarSaida(sb, conv, cli, { texto: cfg.pesquisa_texto || PESQUISA_PADRAO, automatica: true });
      if (r.mensagem.status !== 'erro') await sb.from('conversas').update({ pesquisa_pendente: true, pesquisa_em: new Date().toISOString() }).eq('id', conv.id);
      return res.status(200).json({ enviada: r.mensagem.status !== 'erro', aviso: r.aviso });
    }
    return falha(res, 400, 'Ação desconhecida.');
  } catch (e) {
    console.error(e);
    return falha(res, 500, 'Erro nas automações: ' + (e.message || e));
  }
}

async function processar(sb) {
  const { data: pode } = await sb.rpc('pode_processar');
  if (!pode) return { pulado: true };
  const out = { agendadas: 0, erros: 0 };
  const [al, rt, fl] = await Promise.all([sb.rpc('processar_alertas'), sb.rpc('processar_retornos'), sb.rpc('distribuir_fila')]);
  out.alertas = al.data || 0; out.retornos = rt.data || 0; out.distribuidas = fl.data || 0;
  const { data: vencidas } = await sb.from('mensagens_agendadas').select('*').eq('status', 'pendente').lte('enviar_em', new Date().toISOString()).order('enviar_em').limit(30);
  for (const a of vencidas || []) {
    // "reserva" a mensagem para não enviar duas vezes
    const { data: pega } = await sb.from('mensagens_agendadas').update({ status: 'enviando' }).eq('id', a.id).eq('status', 'pendente').select('id');
    if (!pega?.length) continue;
    try {
      const { data: conv } = await sb.from('conversas').select('*').eq('id', a.conversa_id).single();
      const { data: cli } = await sb.from('clientes').select('*').eq('id', conv.cliente_id).single();
      if (cli.bloqueado) throw new Error('O contato está bloqueado.');
      const r = await enviarSaida(sb, conv, cli, { texto: a.texto, autor_id: a.autor_id });
      if (r.mensagem.status === 'erro') throw new Error(r.mensagem.erro || 'Falha no envio');
      await sb.from('mensagens_agendadas').update({ status: 'enviada', enviada_em: new Date().toISOString() }).eq('id', a.id);
      out.agendadas++;
    } catch (e) {
      out.erros++;
      await sb.from('mensagens_agendadas').update({ status: 'erro', erro: String(e.message || e).slice(0, 300) }).eq('id', a.id);
      await sb.from('notificacoes').insert({ user_id: a.autor_id, empresa_id: a.empresa_id, tipo: 'alerta', titulo: 'Mensagem agendada não foi enviada', texto: String(e.message || e).slice(0, 200), link: 'chat:' + a.conversa_id });
    }
  }
  try { out.disparos = await enviarDisparos(sb); } catch (e) { console.error('disparos', e); }
  out.midias = await limparMidias(sb);
  return out;
}

// Apaga as fotos, vídeos, áudios e documentos com mais de 6 meses das conversas que não estão
// salvas nem favoritas. A mensagem continua no histórico, só que sem o arquivo.
async function limparMidias(sb) {
  const { data: pode } = await sb.rpc('pode_limpar_midias');
  if (!pode) return 0;
  let total = 0;
  for (let rodada = 0; rodada < 5; rodada++) {
    const { data: lista, error } = await sb.rpc('midias_para_limpar', { p_limite: 100 });
    if (error) { console.error('limpar mídias', error); break; }
    if (!lista?.length) break;
    const arquivos = [...new Set(lista.filter((m) => m.apagar_arquivo).map((m) => m.midia_path))];
    if (arquivos.length) {
      const { error: e2 } = await sb.storage.from('arquivos').remove(arquivos);
      if (e2) { console.error('limpar mídias (armazenamento)', e2); break; }
    }
    const { error: e3 } = await sb.from('mensagens').update({ midia_path: null, midia_apagada_em: new Date().toISOString() }).in('id', lista.map((m) => m.id));
    if (e3) { console.error('limpar mídias (mensagens)', e3); break; }
    total += lista.length;
    if (lista.length < 100) break;
    // ainda tem mais: libera a próxima rodada já no próximo minuto
    if (rodada === 4) await sb.from('_config').update({ atualizado_em: new Date(Date.now() - 86400000).toISOString() }).eq('chave', 'ultima_limpeza_midias');
  }
  return total;
}

/* ---------- disparos ---------- */
const ERRO_GERAL = [190, 10, 200, 368, 131031, 131042, 131048, 132000, 132001, 132005, 132007, 132012, 132015, 132016]; // vale para todos: pausa o disparo
const ERRO_ESPERAR = [4, 80007, 130429]; // rápido demais: devolve para a lista e tenta no próximo minuto
const TEMPO_MAX = 6000, LOTE = 5;

const primeiroNome = (n) => { const p = String(n || '').trim().split(/\s+/)[0] || ''; return /^\p{L}/u.test(p) ? p : 'cliente'; };
const trocarNome = (t, cli) => String(t).replace(/\{nome\}/gi, () => primeiroNome(cli.nome));
// a Meta não aceita quebra de linha nem muitos espaços dentro de um campo
export const montarDisparo = (d, cli) => {
  const params = (d.params || []).map((p) => trocarNome(p, cli).replace(/\s+/g, ' ').trim());
  const texto = d.teste ? trocarNome(d.corpo, cli) : d.corpo;
  const nums = [...new Set([...d.corpo.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((x) => Number(x[1])))].sort((a, b) => a - b);
  return { params, texto: texto.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n) => params[nums.indexOf(Number(n))] ?? '') };
};

async function enviarDisparos(sb) {
  const fim = Date.now() + TEMPO_MAX; let total = 0;
  const { data: ativos, error } = await sb.from('disparos').select('*').in('status', ['agendado', 'enviando']).lte('enviar_em', new Date().toISOString()).order('enviar_em').limit(50);
  if (error || !ativos?.length) return 0; // sem disparos (ou a parte de disparos ainda não foi instalada no banco)
  let fila = [];
  for (const d of ativos) {
    const { data: conta } = await sb.from('whatsapp_contas').select('ativo').eq('empresa_id', d.empresa_id).maybeSingle();
    if (d.teste && conta?.ativo) await sb.rpc('pausar_disparo_erro', { p_disparo: d.id, p_motivo: 'Este disparo foi criado em modo de teste. Agora que o WhatsApp está conectado, cancele e crie outro com um modelo aprovado.' });
    else if (!d.teste && !conta?.ativo) await sb.rpc('pausar_disparo_erro', { p_disparo: d.id, p_motivo: 'O WhatsApp foi desconectado.' });
    else fila.push(d);
  }
  // um lote de cada disparo por vez, para uma loja não segurar as outras
  while (fila.length && Date.now() < fim) {
    const d = fila.shift();
    const { data: envios, error: e1 } = await sb.rpc('pegar_envios', { p_disparo: d.id, p_limite: LOTE });
    if (e1) { console.error('disparo', d.id, e1); continue; }
    if (!envios?.length) continue;
    const r = await Promise.all(envios.map((e) => enviarUm(sb, d, e)));
    total += r.filter((x) => x === 'ok').length;
    if (!r.includes('parar')) fila.push(d);
  }
  return total;
}

async function enviarUm(sb, d, e) {
  const marcar = (dados) => sb.from('disparo_envios').update(dados).eq('id', e.id);
  try {
    const { data: cli } = await sb.from('clientes').select('*').eq('id', e.cliente_id).maybeSingle();
    const pular = !cli ? 'O contato foi excluído.' : cli.nao_disparo ? 'O cliente saiu da lista.' : cli.bloqueado ? 'O contato está bloqueado.' : !cli.whatsapp ? 'O contato está sem WhatsApp.' : '';
    if (pular) { await marcar({ status: 'pulada', erro: pular }); return 'pulada'; }
    const { data: cid, error } = await sb.rpc('conversa_do_disparo', { p_cliente: cli.id });
    if (error) throw error;
    const { data: conv } = await sb.from('conversas').select('*').eq('id', cid).single();
    const { params, texto } = montarDisparo(d, cli);
    // "automatica": não conta como resposta da equipe, então quem estava esperando atendimento continua esperando
    const r = await enviarSaida(sb, conv, cli, { tipo: 'modelo', texto, modelo: { nome: d.modelo, idioma: d.idioma, params }, autor_id: d.criado_por, automatica: true, sem_registro_erro: true });
    if (r.erro) {
      if (ERRO_ESPERAR.includes(r.codigo)) { await marcar({ status: 'pendente', pego_em: null }); return 'parar'; }
      if (ERRO_GERAL.includes(r.codigo)) {
        await marcar({ status: 'pendente', pego_em: null });
        await sb.rpc('pausar_disparo_erro', { p_disparo: d.id, p_motivo: r.erro });
        return 'parar';
      }
      if (r.codigo === 131050) await tirarDosDisparos(sb, cli.id);
      await marcar({ status: 'erro', erro: r.erro }); return 'erro';
    }
    await marcar({ status: 'enviada', mensagem_id: r.mensagem.id, enviado_em: r.mensagem.criado_em });
    // o lembrete de retorno já tinha sido criado: o disparo não deve criar outro
    if (conv.retorno_em && conv.ultima_msg_em && conv.retorno_em >= conv.ultima_msg_em) await sb.from('conversas').update({ retorno_em: new Date().toISOString() }).eq('id', conv.id);
    return 'ok';
  } catch (er) {
    await marcar({ status: 'erro', erro: String(er.message || er).slice(0, 300) });
    return 'erro';
  }
}
